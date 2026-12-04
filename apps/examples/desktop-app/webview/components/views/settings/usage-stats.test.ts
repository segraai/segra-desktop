import { describe, expect, it } from "vitest";
import {
	busiestDay,
	dailyAverage,
	deltaPercent,
	formatCompact,
	formatDay,
	isEmpty,
	sumPeriod,
	type UsageDay,
} from "./usage-stats";

const day = (p: Partial<UsageDay> = {}): UsageDay => ({
	date: "2025-11-05",
	messages: 0,
	inputTokens: 0,
	outputTokens: 0,
	cost: 0,
	chats: 0,
	byModel: {},
	...p,
});

describe("usage-stats", () => {
	it("sums periods", () => {
		expect(
			sumPeriod([
				day({
					messages: 2,
					inputTokens: 10,
					outputTokens: 5,
					cost: 0.5,
					chats: 1,
				}),
				day({ messages: 1, inputTokens: 1, cost: 0.25, chats: 2 }),
			]),
		).toEqual({ messages: 3, tokens: 16, chats: 3, cost: 0.75 });
		expect(sumPeriod([])).toEqual({
			messages: 0,
			tokens: 0,
			chats: 0,
			cost: 0,
		});
	});

	it("computes delta with a safe zero-previous case", () => {
		expect(deltaPercent(150, 100)).toBe(50);
		expect(deltaPercent(50, 100)).toBe(-50);
		expect(deltaPercent(0, 100)).toBe(-100);
		expect(deltaPercent(10, 0)).toBeNull();
		expect(deltaPercent(0, 0)).toBeNull();
	});

	it("finds the busiest day, ignoring all-zero data", () => {
		const days = [
			day({ date: "2025-11-01", messages: 1 }),
			day({ date: "2025-11-02", messages: 5 }),
		];
		expect(busiestDay(days, "messages")?.date).toBe("2025-11-02");
		expect(busiestDay([day(), day()], "tokens")).toBeNull();
	});

	it("averages safely", () => {
		expect(dailyAverage(90, 30)).toBe(3);
		expect(dailyAverage(5, 0)).toBe(0);
	});

	it("detects empty data", () => {
		expect(isEmpty([day(), day()])).toBe(true);
		expect(isEmpty([day(), day({ chats: 1 })])).toBe(false);
	});

	it("formats compact numbers", () => {
		expect(formatCompact(0)).toBe("0");
		expect(formatCompact(999)).toBe("999");
		expect(formatCompact(48_300)).toBe("48.3k");
		expect(formatCompact(1_200_000)).toBe("1.2M");
		expect(formatCompact(250_000)).toBe("250k");
		expect(formatCompact(3_000_000_000)).toBe("3B");
	});

	it("formats days", () => {
		expect(formatDay("2025-11-05")).toBe("Nov 5");
		expect(formatDay("2025-01-31")).toBe("Jan 31");
	});
});

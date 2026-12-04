import { describe, expect, it } from "vitest";
import {
	CREDIT_USD,
	cellOf,
	familiesIn,
	familyFor,
	formatUsd,
	niceMax,
	totalOf,
} from "./usage-prices";
import type { UsageDay } from "./usage-stats";

const day = (byModel: UsageDay["byModel"]): UsageDay => ({
	date: "2026-12-01",
	messages: 0,
	inputTokens: 0,
	outputTokens: 0,
	cost: 0,
	chats: 0,
	byModel,
});

describe("usage-prices", () => {
	it("prices cells; cached tokens use the input rate for Segra models", () => {
		const glm = familyFor("glm");
		const c = cellOf({ r: 2, i: 1_000_000, c: 1_000_000, o: 1_000_000 }, glm);
		expect(c).toMatchObject({ r: 2, t: 3_000_000 });
		expect(c.usd).toBeCloseTo((1462 * 2 + 4595) * CREDIT_USD, 6);
		const ds = familyFor("deepseek");
		expect(cellOf({ r: 1, i: 0, c: 1_000_000, o: 0 }, ds).usd).toBeCloseTo(
			0.006,
		);
		expect(cellOf(undefined, glm)).toEqual({ r: 0, t: 0, usd: 0 });
	});

	it("unknown families cost nothing but still count tokens and replies", () => {
		const f = familyFor("claude-x");
		expect(cellOf({ r: 1, i: 10, c: 5, o: 1 }, f)).toEqual({
			r: 1,
			t: 16,
			usd: 0,
		});
	});

	it("totals across days and orders known families first", () => {
		const days = [
			day({
				zeta: { r: 1, i: 1, c: 0, o: 0 },
				"0gm": { r: 3, i: 0, c: 0, o: 1_000_000 },
			}),
			day({ glm: { r: 2, i: 0, c: 0, o: 0 } }),
		];
		expect(totalOf(days, "r")).toBe(6);
		expect(totalOf(days, "usd")).toBeCloseTo(495 * CREDIT_USD, 6);
		expect(familiesIn(days).map((f) => f.id)).toEqual(["glm", "0gm", "zeta"]);
	});

	it("values flash and glm days at Segra credit rates", () => {
		const days = [
			day({ "glm-flash": { r: 182, i: 10_078_503, c: 0, o: 120_366 } }),
			day({ glm: { r: 6, i: 86_142, c: 258_368, o: 27_013 } }),
		];
		expect(totalOf(days, "usd")).toBeCloseTo(2.1413, 3);
	});

	it("rounds chart maxima and formats dollars", () => {
		expect(niceMax(0)).toBe(1);
		expect(niceMax(0.3)).toBe(0.5);
		expect(niceMax(7)).toBe(10);
		expect(niceMax(120)).toBe(200);
		expect(formatUsd(0.001)).toBe("<$0.01");
		expect(formatUsd(0)).toBe("$0.00");
		expect(formatUsd(11.663)).toBe("$11.66");
		expect(formatUsd(250.4)).toBe("$250");
	});
});

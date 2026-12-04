// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StatTiles, UsageDashboard } from "./usage-dashboard";
import type { UsageStats } from "./usage-stats";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({ desktopClient: { invoke } }));

function makeStats(fill: boolean): UsageStats {
	const days = Array.from({ length: 60 }, (_, i) => ({
		date: `2025-${i < 30 ? "09" : "10"}-${String((i % 30) + 1).padStart(2, "0")}`,
		messages: fill && i >= 30 ? 2 : fill ? 1 : 0,
		inputTokens: fill && i >= 30 ? 1000 : 0,
		outputTokens: fill && i >= 30 ? 500 : 0,
		cost: fill && i >= 30 ? 0.01 : 0,
		chats: fill && i >= 30 ? 1 : 0,
		byModel:
			fill && i >= 30
				? {
						glm: { r: 1, i: 400_000, c: 400_000, o: 100_000 },
						mystery: { r: 1, i: 100, c: 0, o: 50 },
					}
				: {},
	}));
	return {
		generatedAt: 0,
		days,
		models: [{ model: "segra-1", messages: 60, tokens: 45000 }],
		workspaces: [{ name: "proj", messages: 60, tokens: 45000 }],
		chats30: 7,
	};
}

describe("UsageDashboard", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
		invoke.mockReset();
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => root.unmount());
		container.remove();
	});

	async function mount() {
		await act(async () => {
			root.render(<UsageDashboard />);
		});
		await act(async () => {});
	}

	it("renders spend tiles, the by-model table and switches metric", async () => {
		invoke.mockResolvedValue(makeStats(true));
		await mount();
		const text = container.textContent ?? "";
		expect(text).toContain("Per day, by model");
		expect(text).toContain("Based on chats stored on this computer");
		expect(text).toContain("not a ledger of credits actually charged");
		expect(text).toContain("GLM-5.3");
		expect(text).toContain("mystery"); // unknown family in legend and table
		expect(container.querySelector('[aria-label="By model"]')).not.toBeNull();
		expect(
			container.querySelector('svg[aria-label^="Stacked daily dollars"]'),
		).not.toBeNull();
		const tokens = [...container.querySelectorAll("button")].find(
			(b) => b.textContent === "Tokens",
		);
		await act(async () => tokens?.click());
		expect(
			container.querySelector('svg[aria-label^="Stacked daily tokens"]'),
		).not.toBeNull();
		const replies = [...container.querySelectorAll("button")].find(
			(b) => b.textContent === "Replies",
		);
		await act(async () => replies?.click());
		expect(
			container.querySelector('svg[aria-label^="Stacked daily replies"]'),
		).not.toBeNull();
	});

	it("StatTiles shows est. spend, tokens, replies and average", () => {
		const html = document.createElement("div");
		const r = createRoot(html);
		act(() => r.render(<StatTiles stats={makeStats(true)} />));
		const text = html.textContent ?? "";
		expect(text).toContain("Est. spend");
		expect(text).toContain("~$");
		expect(text).toContain("Avg per day");
		expect(text).toContain("60"); // replies: 30 days x 2
		act(() => r.unmount());
	});

	it("steps through days with the arrow keys", async () => {
		invoke.mockResolvedValue(makeStats(true));
		await mount();
		const svg = container.querySelector(
			'svg[aria-label^="Stacked"]',
		) as SVGSVGElement;
		await act(async () => {
			svg.dispatchEvent(
				new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
			);
		});
		expect(container.textContent).toContain("Oct 29");
	});

	it("refresh skips the cache", async () => {
		invoke.mockResolvedValue(makeStats(true));
		await mount();
		expect(invoke).toHaveBeenLastCalledWith("usage_stats", undefined);
		const refresh = container.querySelector('[aria-label="Refresh usage"]');
		await act(async () => (refresh as HTMLButtonElement).click());
		expect(invoke).toHaveBeenLastCalledWith("usage_stats", { fresh: true });
	});

	it("shows an empty state when all days are zero", async () => {
		invoke.mockResolvedValue(makeStats(false));
		await mount();
		expect(container.textContent).toContain("No usage on this computer yet");
	});

	it("shows an error and retries", async () => {
		invoke.mockRejectedValueOnce(new Error("boom"));
		await mount();
		expect(container.textContent).toContain("Try again");
		invoke.mockResolvedValue(makeStats(true));
		const retry = [...container.querySelectorAll("button")].find((b) =>
			b.textContent?.includes("Try again"),
		);
		await act(async () => retry?.click());
		expect(container.textContent).toContain("GLM-5.3");
	});
});

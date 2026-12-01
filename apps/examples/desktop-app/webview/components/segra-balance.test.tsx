// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SegraBalance, WorkingExtraHardBanner } from "./segra-balance";

const { invoke, openExternalUrl, handlers } = vi.hoisted(() => ({
	invoke: vi.fn(),
	openExternalUrl: vi.fn(),
	handlers: new Map<string, (payload: unknown) => void>(),
}));
vi.mock("@/lib/desktop-client", () => ({
	desktopClient: {
		invoke,
		subscribe: vi.fn((name: string, handler: (payload: unknown) => void) => {
			handlers.set(name, handler);
			return () => {};
		}),
		subscribeTransportState: vi.fn((listener: (state: string) => void) => {
			listener("connected");
			return () => {};
		}),
	},
	openExternalUrl,
}));

describe("SegraBalance", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
		invoke.mockReset();
		openExternalUrl.mockReset();
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => root.unmount());
		container.remove();
	});

	async function renderWith(account: Record<string, unknown>) {
		invoke.mockResolvedValue({
			account,
			proUrl: "https://segra.ai/pro",
		});
		await act(async () => {
			root.render(<SegraBalance />);
		});
		await act(async () => {});
	}

	const button = (label: string) =>
		[...container.querySelectorAll("button")].find(
			(candidate) => candidate.textContent === label,
		);

	it("offers Try Pro when free credits are used up", async () => {
		await renderWith({
			billing: "wallet",
			userId: "u",
			tier: "free",
			credits: 0,
			status: "empty",
		});
		expect(container.textContent).toContain("Balance used up");
		await act(async () => button("Try Pro")?.click());
		expect(openExternalUrl).toHaveBeenCalledWith("https://segra.ai/pro");
	});

	it("offers Try Pro on a free account with credits left", async () => {
		await renderWith({
			billing: "wallet",
			userId: "u",
			tier: "free",
			credits: 120,
			status: "ok",
		});
		expect(container.textContent).toContain("120 credits left");
		expect(button("Try Pro")).toBeDefined();
	});

	it("shows only the balance on a Pro account, even when used up", async () => {
		await renderWith({
			billing: "wallet",
			userId: "u",
			tier: "paid",
			credits: 0,
			status: "empty",
		});
		expect(button("Try Pro")).toBeUndefined();
		expect(container.textContent).toBe("Balance used up");
	});

	it("reloads the balance when refresh is clicked", async () => {
		await renderWith({
			billing: "wallet",
			userId: "u",
			tier: "paid",
			credits: 5,
			status: "ok",
		});
		const calls = invoke.mock.calls.length;
		await act(async () => {
			container
				.querySelector<HTMLButtonElement>('[aria-label="Refresh credits"]')
				?.click();
		});
		expect(invoke.mock.calls.length).toBe(calls + 1);
	});

	it("shows nothing for an account without a credit balance", async () => {
		await renderWith({
			billing: "legacy",
			userId: "u",
			creditBalanceUsd: 5,
		} as never);
		expect(container.textContent).toBe("");
	});

	it("polls every 30 s, and every 10 s while a chat session runs", async () => {
		vi.useFakeTimers();
		try {
			await renderWith({ userId: "u", credits: 5, status: "ok" });
			invoke.mockClear();
			await act(async () => vi.advanceTimersByTimeAsync(30_000));
			expect(invoke).toHaveBeenCalledTimes(1);

			await act(async () =>
				handlers.get("chat_session_status")?.({ status: "running" }),
			);
			invoke.mockClear();
			await act(async () => vi.advanceTimersByTimeAsync(30_000));
			expect(invoke).toHaveBeenCalledTimes(3);
		} finally {
			vi.useRealTimers();
		}
	});

	it("shows Working extra hard while the account is rebalancing", async () => {
		invoke.mockResolvedValue({
			account: { userId: "u", credits: 5, status: "ok", rebalancing: true },
		});
		await act(async () => {
			root.render(<WorkingExtraHardBanner />);
		});
		await act(async () => {});
		expect(container.textContent).toContain("Working extra hard");
	});
});

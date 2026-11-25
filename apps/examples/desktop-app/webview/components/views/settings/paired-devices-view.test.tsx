// @vitest-environment jsdom

import { act, type HTMLAttributes } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PairedDevicesContent } from "./paired-devices-view";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock("@/lib/desktop-client", () => ({
	desktopClient: { invoke: invokeMock },
}));

vi.mock("@/components/ui/scroll-area", () => ({
	ScrollArea: ({ children, ...props }: HTMLAttributes<HTMLDivElement>) => (
		<div {...props}>{children}</div>
	),
}));

const off = {
	enabled: false,
	addresses: [],
	availableAddresses: [{ address: "100.64.1.2", name: "tailscale0" }],
	devices: [],
	pending: [],
};
const on = {
	...off,
	enabled: true,
	addresses: ["100.64.1.2"],
	devices: [{ id: "d1", name: "Pixel" }],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	invokeMock.mockReset();
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

function button(text: string): HTMLElement {
	const el = [...document.body.querySelectorAll<HTMLElement>("button")].find(
		(b) => b.textContent?.trim() === text,
	);
	expect(el).toBeDefined();
	return el as HTMLElement;
}

async function click(el: Element) {
	await act(async () => {
		el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		await Promise.resolve();
	});
}

async function render(status: unknown, extra: Record<string, unknown> = {}) {
	invokeMock.mockImplementation(async (command: string) => {
		if (command in extra) return extra[command];
		if (command === "mobile_status") return status;
		throw new Error(`Unexpected command: ${command}`);
	});
	await act(async () => root.render(<PairedDevicesContent />));
	await vi.waitFor(() => expect(invokeMock).toHaveBeenCalled());
	await act(async () => {});
}

describe("PairedDevicesContent", () => {
	it("enables phone control with the chosen address", async () => {
		await render(off, { mobile_enable: on });
		expect(container.textContent).toContain("Tailscale");
		await click(container.querySelector('[role="checkbox"]') as Element);
		await click(button("Turn on phone control"));
		expect(invokeMock).toHaveBeenCalledWith("mobile_enable", {
			addresses: ["100.64.1.2"],
		});
		expect(container.textContent).toContain("Phone control is on");
	});

	it("shows a QR for an invite and confirms a pending request", async () => {
		const pending = {
			...on,
			pending: [{ requestId: "r1", name: "Pixel 9", code: "123456" }],
		};
		await render(pending, {
			mobile_invite: { v: 1, urls: [], pin: "x", invitation: "y" },
			mobile_confirm: on,
		});
		await click(button("Pair a phone"));
		expect(
			container.querySelector('[aria-label="QR code for pairing a phone"] svg'),
		).not.toBeNull();
		expect(container.textContent).toContain("123456");
		await click(button("Confirm"));
		expect(invokeMock).toHaveBeenCalledWith("mobile_confirm", {
			requestId: "r1",
		});
		expect(container.querySelector("svg[role], [aria-label^='QR']")).toBeNull();
	});

	it("revokes a device after confirmation", async () => {
		await render(on, { mobile_revoke: { ...on, devices: [] } });
		await click(button("Revoke"));
		const buttons = [...document.body.querySelectorAll("button")].filter(
			(b) => b.textContent === "Revoke",
		);
		await click(buttons[buttons.length - 1] as Element);
		expect(invokeMock).toHaveBeenCalledWith("mobile_revoke", {
			deviceId: "d1",
		});
	});
});

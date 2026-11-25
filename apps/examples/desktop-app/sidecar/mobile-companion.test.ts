import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileCompanion } from "./mobile-companion";
import type { SidecarContext } from "./types";

const { serve, stop, session, nets } = vi.hoisted(() => ({
	nets: { wifi: "192.168.0.8" },
	serve: vi.fn(),
	stop: vi.fn(),
	session: vi.fn(),
}));
vi.mock("./types", () => ({ BunRuntime: { serve } }));
vi.mock("./mobile-sessions", () => ({ handleMobileSessionRequest: session }));
vi.mock("node:os", async (load) => ({
	...(await load<typeof import("node:os")>()),
	networkInterfaces: () => ({
		wifi: [
			{
				family: "IPv4",
				address: nets.wifi,
				netmask: "255.255.255.0",
				internal: false,
			},
		],
		tailscale0: [
			{
				family: "IPv4",
				address: "100.64.0.3",
				netmask: "255.192.0.0",
				internal: false,
			},
		],
	}),
}));
let dir: string;
let mobile: MobileCompanion;
const ctx = {} as SidecarContext;
const selected = ["192.168.0.8", "100.64.0.3"];
function post(path: string, body: object, token?: string) {
	const req = new Request("https://192.168.0.8:3137/v1/" + path, {
		method: "POST",
		body: JSON.stringify(body),
		headers: token ? { Authorization: "Bearer " + token } : {},
	});
	return mobile.fetch(req);
}
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "segra-phone-test-"));
	mobile = new MobileCompanion(ctx, dir);
	serve.mockReset().mockImplementation(() => ({ stop }));
	stop.mockClear();
	nets.wifi = "192.168.0.8";
	session.mockReset().mockResolvedValue({ sessions: [] });
});
afterEach(() => {
	mobile.close();
	rmSync(dir, { recursive: true, force: true });
});
describe("phone pairing", () => {
	it("requires a selected address, a one-time invite, and matching desktop confirmation; remembers and revokes credentials", async () => {
		expect(mobile.status().enabled).toBe(false);
		expect(() =>
			mobile.manage("mobile_enable", { addresses: ["0.0.0.0"] }),
		).toThrow();
		mobile.manage("mobile_enable", { addresses: selected });
		expect(serve.mock.calls.map(([options]) => options.hostname)).toEqual(
			selected,
		);
		const qr = mobile.manage("mobile_invite", {});
		if (!("invitation" in qr)) throw new Error("expected an invitation");
		expect(qr.pin).toHaveLength(44);
		expect(qr.urls).toEqual(selected.map((a) => "https://" + a + ":3137"));
		expect((await post("sessions", {})).status).toBe(401);
		const pairing = { name: "Pixel", invitation: qr.invitation };
		const { requestId, secret, code } = await (
			await post("pair", pairing)
		).json();
		expect(code).toMatch(/^\d{6}$/);
		expect((await post("pair", pairing)).status).toBe(403);
		expect(mobile.status().pending).toEqual([
			{ name: "Pixel", requestId, code },
		]);
		const poll = { requestId, secret };
		expect(await (await post("pair/status", poll)).json()).toEqual({
			state: "pending",
		});
		mobile.manage("mobile_confirm", { requestId });
		expect(
			(await post("pair/status", { requestId, secret: "wrong" })).status,
		).toBe(403);
		const { token } = await (await post("pair/status", poll)).json();
		expect(token).toHaveLength(43);
		expect((await post("sessions", {}, token)).status).toBe(200);
		const deviceId = mobile.status().devices[0].id;
		expect(session).toHaveBeenCalledWith(ctx, "sessions", {}, deviceId);
		expect((await post("invoke", { command: "read_file" }, token)).status).toBe(
			404,
		);
		const file = join(dir, "profile.json");
		expect(readFileSync(file, "utf8")).not.toContain(token);
		if (process.platform !== "win32")
			expect(statSync(file).mode & 0o777).toBe(0o600);
		mobile.close();
		mobile = new MobileCompanion(ctx, dir);
		mobile.start();
		expect((await post("sessions", {}, token)).status).toBe(200);
		mobile.manage("mobile_revoke", { deviceId });
		expect((await post("sessions", {}, token)).status).toBe(401);
		mobile.manage("mobile_disable", {});
		expect(mobile.status().enabled).toBe(false);
		expect(stop).toHaveBeenCalledWith(true);
	});
	it("expires an unused invitation and cancels pending pairings on disable", async () => {
		mobile.manage("mobile_enable", { addresses: [selected[0]] });
		const qr = mobile.manage("mobile_invite", {});
		if (!("invitation" in qr)) throw new Error("expected invite");
		const now = Date.now();
		const clock = vi.spyOn(Date, "now").mockReturnValue(now + 6 * 60_000);
		try {
			expect(
				(await post("pair", { name: "phone", invitation: qr.invitation }))
					.status,
			).toBe(403);
		} finally {
			clock.mockRestore();
		}
		const next = mobile.manage("mobile_invite", {});
		if (!("invitation" in next)) throw new Error("expected invite");
		const p = await (
			await post("pair", { name: "phone", invitation: next.invitation })
		).json();
		mobile.manage("mobile_disable", {});
		mobile.manage("mobile_enable", { addresses: [selected[0]] });
		expect((await post("pair/status", p)).status).toBe(403);
	});
	it("drops an approved device whose credential expires uncollected", async () => {
		mobile.manage("mobile_enable", { addresses: [selected[0]] });
		const qr = mobile.manage("mobile_invite", {});
		if (!("invitation" in qr)) throw new Error("expected invite");
		const p = await (
			await post("pair", { name: "phone", invitation: qr.invitation })
		).json();
		mobile.manage("mobile_confirm", { requestId: p.requestId });
		expect(mobile.status().devices).toHaveLength(1);
		const clock = vi
			.spyOn(Date, "now")
			.mockReturnValue(Date.now() + 6 * 60_000);
		try {
			expect(mobile.status().devices).toHaveLength(0);
		} finally {
			clock.mockRestore();
		}
	});
	async function pairPhone() {
		const qr = mobile.manage("mobile_invite", {});
		if (!("invitation" in qr)) throw new Error("expected invite");
		const p = await (
			await post("pair", { name: "phone", invitation: qr.invitation })
		).json();
		mobile.manage("mobile_confirm", { requestId: p.requestId });
		return p;
	}
	it("refuses a revoked token on its next request", async () => {
		mobile.manage("mobile_enable", { addresses: [selected[0]] });
		const p = await pairPhone();
		const { token } = await (await post("pair/status", p)).json();
		expect((await post("sessions", {}, token)).status).toBe(200);
		mobile.manage("mobile_revoke", { deviceId: mobile.status().devices[0].id });
		expect((await post("sessions", {}, token)).status).toBe(401);
	});
	it("removes an approved but uncollected device when a new invite is made", async () => {
		mobile.manage("mobile_enable", { addresses: [selected[0]] });
		const p = await pairPhone();
		expect(mobile.status().devices).toHaveLength(1);
		mobile.manage("mobile_invite", {});
		expect(mobile.status().devices).toHaveLength(0);
		expect((await post("pair/status", p)).status).toBe(403);
	});
	it("lets a lost token reply be retried until the phone first uses it", async () => {
		mobile.manage("mobile_enable", { addresses: [selected[0]] });
		const p = await pairPhone();
		expect((await post("pair/status", p)).status).toBe(200);
		const { token } = await (await post("pair/status", p)).json();
		expect((await post("sessions", {}, token)).status).toBe(200);
		expect((await post("pair/status", p)).status).toBe(403);
		mobile.manage("mobile_invite", {});
		expect(mobile.status().devices).toHaveLength(1);
	});
	it("forgets an approved but unused device when phone control is turned off", async () => {
		mobile.manage("mobile_enable", { addresses: [selected[0]] });
		await pairPhone();
		mobile.manage("mobile_disable", {});
		expect(mobile.status().devices).toHaveLength(0);
	});
	it("follows an interface to its new address and reports it in reply urls", async () => {
		mobile.manage("mobile_enable", { addresses: [selected[0]] });
		const p = await pairPhone();
		const { token } = await (await post("pair/status", p)).json();
		nets.wifi = "192.168.0.9";
		mobile.start();
		expect(mobile.status().addresses).toEqual(["192.168.0.9"]);
		expect(serve.mock.calls.at(-1)?.[0].hostname).toBe("192.168.0.9");
		const body = await (await post("sessions", {}, token)).json();
		expect(body.urls).toEqual(["https://192.168.0.9:3137"]);
	});
	it("does not follow an interface onto a different network", () => {
		mobile.manage("mobile_enable", { addresses: [selected[0]] });
		nets.wifi = "10.0.0.5";
		mobile.start();
		expect(mobile.status().addresses).toEqual([selected[0]]);
		expect(serve.mock.calls.some(([o]) => o.hostname === "10.0.0.5")).toBe(
			false,
		);
	});
});

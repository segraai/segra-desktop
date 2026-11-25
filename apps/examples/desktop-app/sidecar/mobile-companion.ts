import { execFileSync } from "node:child_process";
import {
	createHash,
	randomBytes,
	randomInt,
	randomUUID,
	X509Certificate,
} from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { resolveClineDataDir } from "@cline/shared/storage";
import { handleMobileSessionRequest } from "./mobile-sessions";
import { BunRuntime, type SidecarContext } from "./types";

const PORT = 3137;
const PAIRING_TTL = 5 * 60_000;
const actions = ["sessions", "history", "answer", "send", "stop"] as const;
type Device = { id: string; name: string; digest: string };
type Profile = {
	addresses: string[];
	// address -> interface name; absent in older profiles
	interfaces?: Record<string, string>;
	devices: Device[];
	cert: string;
	key: string;
};
type Pending = {
	requestId: string;
	name: string;
	code: string;
	secret: string;
	expires: number;
	token?: string;
	deviceId?: string;
};
type Listener = { stop(closeConnections: boolean): unknown };

function secret() {
	return randomBytes(32).toString("base64url");
}

function digest(value: string | Buffer) {
	return createHash("sha256").update(value).digest("base64");
}

function addresses() {
	return Object.entries(networkInterfaces()).flatMap(([name, entries]) =>
		(entries ?? [])
			.filter(
				({ address, family, internal }) =>
					!internal &&
					family === "IPv4" &&
					(/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address) ||
						/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(address)),
			)
			.map(({ address, netmask }) => ({ address, name, netmask })),
	);
}

function ipv4(value: string) {
	return value.split(".").reduce((n, part) => (n << 8) | Number(part), 0) >>> 0;
}

function sameSubnet(a: string, b: string, netmask: string) {
	const mask = ipv4(netmask);
	return (ipv4(a) & mask) >>> 0 === (ipv4(b) & mask) >>> 0;
}

function newProfile(dir: string): Profile {
	mkdirSync(dir, { mode: 0o700, recursive: true });
	const tmp = mkdtempSync(join(dir, ".identity-"));
	try {
		const keyFile = join(tmp, "key.pem");
		const certFile = join(tmp, "cert.pem");
		execFileSync(
			"openssl",
			[
				"req",
				"-x509",
				"-newkey",
				"rsa:2048",
				"-nodes",
				"-sha256",
				"-days",
				"3650",
				"-subj",
				"/CN=Segra Desktop",
				"-keyout",
				keyFile,
				"-out",
				certFile,
			],
			{ stdio: "ignore", timeout: 15000 },
		);
		return {
			key: readFileSync(keyFile, "utf8"),
			cert: readFileSync(certFile, "utf8"),
			devices: [],
			addresses: [],
		};
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
}

function reply(data: unknown, status = 200) {
	return Response.json(data, {
		status,
		headers: { "Cache-Control": "no-store" },
	});
}

export class MobileCompanion {
	private profile?: Profile;
	private loadError?: string;
	private readonly listeners = new Map<string, Listener>();
	private invitation?: { value: string; expires: number };
	private pending?: Pending;
	private timer?: ReturnType<typeof setInterval>;
	private listenError?: string;

	constructor(
		private readonly ctx: SidecarContext,
		private readonly dir = join(resolveClineDataDir(), "mobile-companion"),
	) {
		const file = join(dir, "profile.json");
		if (existsSync(file)) {
			try {
				const profile: Profile = JSON.parse(readFileSync(file, "utf8"));
				new X509Certificate(profile.cert);
				if (
					!Array.isArray(profile.devices) ||
					!Array.isArray(profile.addresses) ||
					!profile.key
				)
					throw new Error();
				this.profile = profile;
			} catch {
				this.loadError =
					"Could not read this desktop’s saved phone pairing profile.";
			}
		}
	}

	private save(profile: Profile) {
		const tmp = join(this.dir, `.profile-${randomUUID()}`);
		try {
			writeFileSync(tmp, JSON.stringify(profile), { mode: 0o600, flag: "wx" });
			renameSync(tmp, join(this.dir, "profile.json"));
		} finally {
			rmSync(tmp, { force: true });
		}
		this.profile = profile;
	}

	// Refresh bindings when a saved LAN or tailnet interface comes back online.
	start() {
		this.syncListeners();
		if (this.profile?.addresses.length && !this.timer) {
			this.timer = setInterval(() => this.syncListeners(), 10000);
			this.timer.unref();
		}
	}

	close() {
		clearInterval(this.timer);
		this.timer = undefined;
		this.invitation = undefined;
		this.dropPending();
		for (const server of this.listeners.values()) server.stop(true);
		this.listeners.clear();
		this.listenError = undefined;
	}

	private syncListeners() {
		let profile = this.profile;
		if (!profile || !BunRuntime) return;
		const found = addresses();
		const names = { ...profile.interfaces };
		const list = [...profile.addresses];
		list.forEach((addr, i) => {
			const here = found.find((e) => e.address === addr);
			if (here) names[addr] ??= here.name;
			else if (names[addr]) {
				const next = found.find(
					// Follow a DHCP renumbering only, never a move to another network.
					(e) =>
						e.name === names[addr] &&
						!list.includes(e.address) &&
						sameSubnet(e.address, addr, e.netmask),
				);
				if (!next) return;
				names[next.address] = names[addr];
				delete names[addr];
				list[i] = next.address;
			}
		});
		if (
			JSON.stringify([list, names]) !==
			JSON.stringify([profile.addresses, profile.interfaces ?? {}])
		) {
			this.save({ ...profile, addresses: list, interfaces: names });
			profile = this.profile as Profile;
		}
		const available = new Set(found.map((entry) => entry.address));

		const selected = profile.addresses.filter((address) =>
			available.has(address),
		);
		for (const [addr, server] of this.listeners) {
			if (selected.includes(addr)) continue;
			server.stop(true);
			this.listeners.delete(addr);
		}
		const failed: string[] = [];
		for (const addr of selected) {
			if (this.listeners.has(addr)) continue;
			try {
				const server = BunRuntime.serve({
					hostname: addr,
					port: PORT,
					tls: { key: profile.key, cert: profile.cert },
					maxRequestBodySize: 64 * 1024,
					idleTimeout: 30,
					fetch: (req: Request) => this.fetch(req),
				}) as Listener;
				this.listeners.set(addr, server);
			} catch {
				failed.push(addr);
			}
		}
		this.listenError = failed.length
			? `Could not listen on ${failed.join(", ")} (port ${PORT}).`
			: profile.addresses.length && !selected.length
				? "Waiting for a selected network address to come online."
				: undefined;
	}

	// Approved but never used: nobody holds this device's credential, so forget it.
	private dropPending() {
		const p = this.pending;
		this.pending = undefined;
		if (p?.token && this.profile)
			this.save({
				...this.profile,
				devices: this.profile.devices.filter((d) => d.id !== p.deviceId),
			});
	}

	private livePending() {
		if (this.pending && this.pending.expires <= Date.now()) this.dropPending();
		return this.pending;
	}

	status() {
		const pending = this.livePending();
		return {
			enabled: Boolean(this.profile?.addresses.length),
			addresses: this.profile?.addresses ?? [],
			availableAddresses: addresses(),
			devices: (this.profile?.devices ?? []).map(({ id, name }) => ({
				id,
				name,
			})),
			pending:
				pending && !pending.token
					? [
							{
								requestId: pending.requestId,
								name: pending.name,
								code: pending.code,
							},
						]
					: [],
			error: this.loadError ?? this.listenError,
		};
	}

	manage(command: string, args: Record<string, unknown>) {
		if (command === "mobile_status") return this.status();
		if (this.loadError) throw new Error(this.loadError);
		if (command === "mobile_enable") {
			const allowed = new Set(addresses().map((entry) => entry.address));
			if (
				!Array.isArray(args.addresses) ||
				!args.addresses.length ||
				!args.addresses.every((a) => typeof a === "string" && allowed.has(a))
			) {
				throw new Error("Select an available Wi-Fi or Tailscale address.");
			}
			const chosen = [...new Set<string>(args.addresses)];
			const found = addresses();
			this.save({
				...(this.profile ?? newProfile(this.dir)),
				addresses: chosen,
				interfaces: Object.fromEntries(
					chosen.map((a) => [
						a,
						found.find((e) => e.address === a)?.name ?? "",
					]),
				),
			});
			this.start();
			return this.status();
		}
		const profile = this.profile;
		if (!profile) throw new Error("Enable phone control first.");
		switch (command) {
			case "mobile_disable":
				this.save({ ...profile, addresses: [] });
				this.close();
				break;
			case "mobile_invite":
				if (!this.listeners.size)
					throw new Error("No selected network is listening.");
				this.dropPending();
				this.invitation = {
					value: secret(),
					expires: Date.now() + PAIRING_TTL,
				};
				return {
					v: 1,
					urls: profile.addresses.map((addr) => `https://${addr}:${PORT}`),
					pin: digest(new X509Certificate(profile.cert).raw),
					invitation: this.invitation.value,
				};
			case "mobile_confirm": {
				const p = this.livePending();
				if (!p || p.requestId !== args.requestId || p.token)
					throw new Error("This pairing request has expired.");
				const token = secret();
				const device = {
					id: randomUUID(),
					name: p.name,
					digest: digest(token),
				};
				this.save({ ...profile, devices: [...profile.devices, device] });
				p.token = token;
				p.deviceId = device.id;
				break;
			}
			case "mobile_reject":
				if (this.pending?.requestId === args.requestId && !this.pending?.token)
					this.pending = undefined;
				break;
			case "mobile_revoke":
				this.save({
					...profile,
					devices: profile.devices.filter((d) => d.id !== args.deviceId),
				});
				if (this.pending?.deviceId === args.deviceId) this.pending = undefined;
				break;
			default:
				throw new Error("Unknown phone control action.");
		}
		return this.status();
	}

	private authorized(req: Request) {
		const token = req.headers
			.get("authorization")
			?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
		return (
			token &&
			this.profile?.devices.find((device) => device.digest === digest(token))
		);
	}

	async fetch(req: Request): Promise<Response> {
		if (
			!this.profile?.addresses.length ||
			req.method !== "POST" ||
			req.headers.has("origin")
		) {
			return reply({ error: "Unavailable" }, 403);
		}
		const path = new URL(req.url).pathname;
		const pair = path === "/v1/pair" || path === "/v1/pair/status";
		if (!pair && !this.authorized(req))
			return reply({ error: "Pair this phone to continue." }, 401);
		let body: Record<string, unknown>;
		try {
			body = await req.json();
			if (!body || typeof body !== "object" || Array.isArray(body))
				throw new Error();
		} catch {
			return reply({ error: "Expected a JSON object." }, 400);
		}
		if (!this.profile?.addresses.length)
			return reply({ error: "Phone control disabled." }, 403);
		if (path === "/v1/pair") {
			const invitation = this.invitation;
			if (
				!invitation ||
				invitation.expires <= Date.now() ||
				body.invitation !== invitation.value
			) {
				return reply({ error: "Scan a fresh pairing code." }, 403);
			}
			const name =
				typeof body.name === "string"
					? body.name
							.trim()
							.replace(/[\p{C}]/gu, "")
							.slice(0, 64)
					: "";
			if (!name) return reply({ error: "Enter a device name." }, 400);
			this.invitation = undefined;
			const pending = {
				requestId: randomUUID(),
				name,
				secret: secret(),
				code: randomInt(1000000).toString().padStart(6, "0"),
				expires: Date.now() + PAIRING_TTL,
			};
			this.pending = pending;
			return reply({
				requestId: pending.requestId,
				secret: pending.secret,
				code: pending.code,
			});
		}
		if (path === "/v1/pair/status") {
			const p = this.livePending();
			if (!p || p.requestId !== body.requestId || p.secret !== body.secret)
				return reply({ error: "Pairing request expired." }, 403);
			if (!p.token) return reply({ state: "pending" });
			// Repeatable until the phone's first authenticated call, so a lost reply can be retried.
			return reply({ state: "approved", token: p.token });
		}
		const device = this.authorized(req);
		if (!device) return reply({ error: "Pair this phone to continue." }, 401);
		if (this.pending?.deviceId === device.id) this.pending = undefined;
		const action = actions.find((action) => path === `/v1/${action}`);
		if (!action) return reply({ error: "Unknown action." }, 404);
		try {
			const result = await handleMobileSessionRequest(
				this.ctx,
				action,
				body,
				device.id,
			);
			const urls = this.profile?.addresses.map((a) => `https://${a}:${PORT}`);
			return reply({ ...(result as object), urls });
		} catch (error) {
			const status = (error as { status?: number } | null)?.status;
			if (
				status &&
				[400, 403, 404, 409, 429].includes(status) &&
				error instanceof Error
			)
				return reply({ error: error.message }, status);
			return reply(
				{ error: "The desktop could not complete the action." },
				500,
			);
		}
	}
}

const companions = new WeakMap<SidecarContext, MobileCompanion>();

export function mobileCompanion(ctx: SidecarContext) {
	let companion = companions.get(ctx);
	if (!companion) {
		companion = new MobileCompanion(ctx);
		companions.set(ctx, companion);
	}
	return companion;
}

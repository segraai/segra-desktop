import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleMobileSessionRequest as handle } from "./mobile-sessions";
import type { SidecarContext } from "./types";

const command = vi.hoisted(() => vi.fn());
const resolveQ = vi.hoisted(() => vi.fn());
const send = vi.hoisted(() => vi.fn());
const account = vi.hoisted(() => vi.fn());
const rows = vi.hoisted(() => ({ list: [] as Record<string, unknown>[] }));

vi.mock("./context", () => ({
	broadcastEvent: vi.fn(),
	findSessionRuntimeBinding: async () => ({ hubClient: { command } }),
	resolveSidecarAskQuestion: resolveQ,
}));
vi.mock("./segra-account", () => ({ fetchSegraAccount: account }));
vi.mock("./chat-session", () => ({ handleChatSessionCommand: send }));
vi.mock("./session-data/messages", () => ({
	readSessionMessages: async () => [],
}));
vi.mock("./session-data/discovery", () => ({
	discoverChatSessions: () => [
		...rows.list,
		{
			sessionId: "s1",
			status: "completed",
			cwd: "/home/me/secret/proj",
			workspaceRoot: "/home/me/secret/proj",
			prompt: "hi",
			startedAt: "1700000000000",
			metadata: { title: "T" },
		},
	],
}));

function ctx(): SidecarContext {
	const pendingQuestions = new Map([
		["q1", { item: { requestId: "q1", sessionId: "s1", question: "?" } }],
	]);
	return {
		liveSessions: new Map(),
		pendingApprovals: new Map(),
		pendingQuestions,
	} as unknown as SidecarContext;
}

let file: string;
beforeEach(() => {
	command.mockReset();
	rows.list = [];
	account.mockReset().mockResolvedValue({ account: null, signedIn: false });
	vi.useRealTimers();
	send.mockReset().mockResolvedValue(undefined);
	resolveQ.mockReset();
	file = join(mkdtempSync(join(tmpdir(), "mobile-")), "ops.json");
});

const op = (n: string) => ({ operationId: `op-${n}-12345678` });

describe("mobile sessions", () => {
	it("lists sessions without paths", async () => {
		const r = (await handle(ctx(), "sessions", {}, "d", file)) as any;
		expect(r.sessions).toHaveLength(1);
		expect(r.sessions[0].workspace).toBe("proj");
		expect(JSON.stringify(r)).not.toContain("/home/me");
	});

	it("sends only credits and status, cached for 30s", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(4e12);
		account.mockResolvedValue({
			account: { credits: 7, status: "ok", userId: "u-secret", tier: "pro" },
			proUrl: "https://x/pro",
			signedIn: true,
		});
		const r = (await handle(ctx(), "sessions", {}, "d", file)) as any;
		expect(r.account).toEqual({ credits: 7, status: "ok" });
		expect(JSON.stringify(r)).not.toMatch(/u-secret|tier|proUrl/);
		await handle(ctx(), "sessions", {}, "d", file);
		expect(account).toHaveBeenCalledTimes(1);
		vi.setSystemTime(4e12 + 31_000);
		account.mockResolvedValue({ account: { credits: "x", status: "ok" } });
		const bad = (await handle(ctx(), "sessions", {}, "d", file)) as any;
		expect(bad.account).toBeNull();
		expect(account).toHaveBeenCalledTimes(2);
		vi.setSystemTime(4e12 + 62_000);
		account.mockRejectedValue(new Error("down"));
		expect(
			((await handle(ctx(), "sessions", {}, "d", file)) as any).account,
		).toBeNull();
	});

	it("does not call a stored failed session failed", async () => {
		rows.list = [
			{
				sessionId: "f1",
				status: "failed",
				exitCode: 1,
				cwd: "/a/b",
				prompt: "x",
				startedAt: "1700000000000",
			},
		];
		const r = (await handle(ctx(), "sessions", {}, "d", file)) as any;
		expect(r.sessions.find((x: any) => x.id === "f1").status).toBe("completed");
	});

	it("reports lastActivityAt and labels chat workspaces", async () => {
		rows.list = [
			{
				sessionId: "c1",
				status: "completed",
				workspaceRoot: "/home/me/.cline/data/workspaces/chat",
				lastActivityAt: "1800000000000",
				startedAt: "1700000000000",
			},
		];
		const r = (await handle(ctx(), "sessions", {}, "d", file)) as any;
		expect(r.sessions[0].workspace).toBe("Chat");
		expect(r.sessions[0].lastActivityAt).toBe(new Date(1.8e12).toISOString());
		expect(r.sessions[1].lastActivityAt).toBe(new Date(1.7e12).toISOString());
		expect(JSON.stringify(r)).not.toContain("/home/me");
	});

	it("rejects foreign sessions and wrong-session answers", async () => {
		await expect(
			handle(ctx(), "history", { sessionId: "nope" }, "d", file),
		).rejects.toMatchObject({ status: 404 });
		const c = ctx();
		(c.pendingQuestions.get("q1") as any).item.sessionId = "other";
		await expect(
			handle(
				c,
				"answer",
				{ sessionId: "s1", requestId: "q1", answer: "a", ...op("a") },
				"d",
				file,
			),
		).rejects.toMatchObject({ status: 409 });
		expect(resolveQ).not.toHaveBeenCalled();
	});

	it("answer twice resolves once; repeated operationId is duplicate across reads of the file", async () => {
		resolveQ.mockReturnValueOnce(true).mockReturnValue(false);
		const body = { sessionId: "s1", requestId: "q1", answer: "a", ...op("1") };
		expect(await handle(ctx(), "answer", body, "d", file)).toEqual({
			ok: true,
			duplicate: false,
		});
		expect(await handle(ctx(), "answer", body, "d", file)).toEqual({
			ok: true,
			duplicate: true,
		});
		expect(resolveQ).toHaveBeenCalledTimes(1);
		expect(statSync(file).mode & 0o777).toBe(0o600);
		expect(Object.keys(JSON.parse(readFileSync(file, "utf8")))).toHaveLength(1);
		await expect(
			handle(ctx(), "answer", { ...body, ...op("2") }, "d", file),
		).rejects.toMatchObject({ status: 409 });
	});

	it("send executes once and validates", async () => {
		const body = { sessionId: "s1", text: "go", ...op("s") };
		await handle(ctx(), "send", body, "d", file);
		expect(await handle(ctx(), "send", body, "d", file)).toEqual({
			ok: true,
			duplicate: true,
		});
		expect(send).toHaveBeenCalledTimes(2); // attach + send, first call only
		await expect(
			handle(
				ctx(),
				"send",
				{ sessionId: "s1", text: "x", operationId: "short" },
				"d",
				file,
			),
		).rejects.toMatchObject({ status: 400 });
	});

	it("send replies before the turn finishes", async () => {
		send
			.mockResolvedValueOnce(undefined)
			.mockReturnValueOnce(new Promise(() => {})); // attach, then a turn that never ends
		const body = { sessionId: "s1", text: "go", ...op("t") };
		expect(await handle(ctx(), "send", body, "d", file)).toEqual({
			ok: true,
			duplicate: false,
		});
	});

	it("stale run and old hub give 409 without plain abort", async () => {
		const body = { sessionId: "s1", runId: "r1", ...op("x") };
		command.mockResolvedValueOnce({
			ok: false,
			error: { code: "stale_run", message: "m" },
		});
		await expect(handle(ctx(), "stop", body, "d", file)).rejects.toMatchObject({
			status: 409,
			message: "The run has already changed. Refresh.",
		});
		command.mockResolvedValueOnce({
			ok: false,
			error: { code: "unsupported_command", message: "m" },
		});
		await expect(handle(ctx(), "stop", body, "d", file)).rejects.toMatchObject({
			status: 409,
			message: "Update Segra Desktop to stop runs from your phone.",
		});
		expect(
			command.mock.calls.every((c) => c[0] === "run.abort_if_current"),
		).toBe(true);
	});
});

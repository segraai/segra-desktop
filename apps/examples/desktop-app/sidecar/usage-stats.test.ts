import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SidecarContext } from "./types";
import { computeUsageStats, modelFamily, usageStats } from "./usage-stats";

const data = vi.hoisted(() => ({
	sessions: [] as Record<string, unknown>[],
	messages: {} as Record<string, unknown[] | null>,
}));

const discover = vi.hoisted(() => vi.fn());
vi.mock("./session-data/discovery", () => ({
	discoverChatSessions: discover,
}));
vi.mock("./session-data/messages", () => ({
	readPersistedChatMessages: (id: string) => {
		if (data.messages[id] === undefined) throw new Error("corrupt");
		return data.messages[id];
	},
}));
vi.mock("@cline/shared/storage", () => ({
	isChatWorkspacePath: (p: string) => p === "/chat",
}));

const ctx = { liveSessions: new Map() } as unknown as SidecarContext;
const NOW = new Date(2026, 5, 15, 12).getTime();
const DAY = 86_400_000;
const at = (daysAgo: number) => NOW - daysAgo * DAY;
const msg = (
	daysAgo: number,
	over: Record<string, unknown> = {},
): Record<string, unknown> => ({
	role: "assistant",
	ts: at(daysAgo),
	metrics: { inputTokens: 10, outputTokens: 5, cost: 0.5 },
	modelInfo: { id: "m1" },
	...over,
});
const session = (id: string, dir: string) => ({
	sessionId: id,
	workspaceRoot: dir,
});

beforeEach(() => {
	data.sessions = [];
	data.messages = {};
	discover.mockReset().mockImplementation(() => data.sessions);
});

describe("computeUsageStats", () => {
	it("returns 60 zero-filled local days ending today", () => {
		const r = computeUsageStats(ctx, NOW);
		expect(r.days).toHaveLength(60);
		expect(r.days[59].date).toBe("2026-06-15");
		expect(r.days[0].date).toBe("2026-04-17");
		expect(r.days.every((d) => d.messages === 0 && d.cost === 0)).toBe(true);
		expect(r.chats30).toBe(0);
	});

	it("counts only assistant messages with metrics, sums cost, window edges", () => {
		data.sessions = [session("a", "/x/proj")];
		data.messages.a = [
			msg(0),
			msg(59),
			msg(60),
			msg(0, { role: "user" }),
			msg(0, { metrics: undefined }),
			msg(0, { ts: "bad" }),
			msg(1, { metrics: { inputTokens: "x", outputTokens: 2, cost: "y" } }),
		];
		const r = computeUsageStats(ctx, NOW);
		expect(r.days[59].messages).toBe(1);
		expect(r.days[59].cost).toBe(0.5);
		expect(r.days[59].inputTokens).toBe(10);
		expect(r.days[0].messages).toBe(1);
		expect(r.days[58]).toMatchObject({
			messages: 1,
			inputTokens: 0,
			outputTokens: 2,
			cost: 0,
		});
		expect(r.days.reduce((n, d) => n + d.messages, 0)).toBe(3);
	});

	it("ranks models and workspaces without full paths", () => {
		data.sessions = [
			session("a", "/home/me/secret/proj"),
			session("b", "/chat"),
			...["c", "d", "e", "f", "g"].map((id) => session(id, `/w/${id}`)),
		];
		data.messages.a = [msg(1), msg(1)];
		data.messages.b = [msg(2, { modelInfo: undefined }), msg(40)];
		for (const [i, id] of ["c", "d", "e", "f", "g"].entries())
			data.messages[id] = [
				msg(3, { metrics: { inputTokens: i + 1, outputTokens: 0 } }),
			];
		const r = computeUsageStats(ctx, NOW);
		expect(r.models.map((m) => m.model)).toEqual(["m1", "Unknown"]);
		expect(r.models[0]).toMatchObject({ messages: 7, tokens: 30 + 15 });
		expect(r.workspaces).toHaveLength(5);
		expect(r.workspaces[0].name).toBe("proj");
		expect(r.workspaces[1].name).toBe("Chat");
		expect(JSON.stringify(r)).not.toContain("secret");
		expect(r.chats30).toBe(7);
	});

	it("counts distinct chats per day and skips corrupt files", () => {
		data.sessions = [
			session("a", "/p/a"),
			session("b", "/p/b"),
			session("bad", "/p/c"),
		];
		data.messages.a = [msg(0), msg(0), msg(5)];
		data.messages.b = [msg(0)];
		const r = computeUsageStats(ctx, NOW);
		expect(r.days[59].chats).toBe(2);
		expect(r.days[54].chats).toBe(1);
		expect(r.chats30).toBe(2);
	});
});

describe("modelFamily", () => {
	it("groups ids into priced families", () => {
		expect(modelFamily("glm-5.3")).toBe("glm");
		expect(modelFamily("glm-5.3-flash")).toBe("glm-flash");
		expect(modelFamily("deepseek-v4-flash")).toBe("deepseek");
		expect(modelFamily("0GM-1.0-35B-A3B")).toBe("0gm");
		expect(modelFamily("z-ai/glm-5.3-flash")).toBe("glm-flash");
		expect(modelFamily("deepseek-ai/DeepSeek-V4.1-Flash-1017-abliterated")).toBe("deepseek");
		expect(modelFamily("openrouter/deepseek/deepseek-v4.1-flash-1017")).toBe("deepseek");
		expect(modelFamily("claude-opus-5-5")).toBe("claude-opus-5-5");
		expect(modelFamily(undefined)).toBe("Unknown");
	});
});

describe("byModel buckets", () => {
	it("splits cache reads out of input per family and clamps", () => {
		data.sessions = [session("a", "/p/a")];
		const m = (id: string | undefined, input: number, cache: unknown) =>
			msg(0, {
				modelInfo: id ? { id } : undefined,
				metrics: {
					inputTokens: input,
					outputTokens: 4,
					cacheReadTokens: cache,
				},
			});
		data.messages.a = [
			m("glm-5.3", 100, 60),
			m("glm-5.3", 50, 10),
			m("glm-5.3-flash", 20, 99),
			m(undefined, 7, undefined),
		];
		const by = computeUsageStats(ctx, NOW).days[59].byModel;
		expect(by.glm).toEqual({ r: 2, i: 80, c: 70, o: 8 });
		expect(by["glm-flash"]).toEqual({ r: 1, i: 0, c: 20, o: 4 });
		expect(by.Unknown).toEqual({ r: 1, i: 7, c: 0, o: 4 });
	});
});

describe("usage_stats command", () => {
	it("leaves out chats that run in a remote environment", () => {
		data.sessions = [session("local", "/x/a"), session("far", "/x/b")];
		data.messages.local = [msg(0)];
		data.messages.far = [msg(0)];
		const remote = {
			liveSessions: new Map([["far", { environmentId: "ssh-1" }]]),
		} as unknown as SidecarContext;
		const r = computeUsageStats(remote, NOW);
		expect(r.chats30).toBe(1);
		expect(r.workspaces.map((w) => w.name)).toEqual(["a"]);
	});

	it("caches for a minute and recomputes when asked to be fresh", () => {
		usageStats(ctx, true);
		usageStats(ctx);
		usageStats(ctx);
		expect(discover).toHaveBeenCalledTimes(1);
		usageStats(ctx, true);
		expect(discover).toHaveBeenCalledTimes(2);
	});
});

import { isChatWorkspacePath } from "@cline/shared/storage";
import { parseF64Value, parseU64Value } from "./session-data/common";
import { discoverChatSessions } from "./session-data/discovery";
import { readPersistedChatMessages } from "./session-data/messages";
import type { SidecarContext } from "./types";

type Json = Record<string, unknown>;
/** Per model family: replies, uncached input, cache-read and output tokens. */
type ModelDay = { r: number; i: number; c: number; o: number };
type Day = {
	date: string;
	messages: number;
	inputTokens: number;
	outputTokens: number;
	cost: number;
	chats: number;
	byModel: Record<string, ModelDay>;
};
type Bucket = { messages: number; tokens: number };
export type UsageStats = {
	generatedAt: number;
	days: Day[];
	models: Array<{ model: string } & Bucket>;
	workspaces: Array<{ name: string } & Bucket>;
	chats30: number;
};

const WINDOW = 60;
const PERIOD = 30;
const CACHE_MS = 60_000;

function dateKey(d: Date): string {
	const p = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Groups raw model ids into the families the dashboard prices. */
export function modelFamily(id: string | undefined): string {
	const m = (id || "").trim();
	const l = m.toLowerCase();
	if (!m) return "Unknown";
	if (l.includes("glm-5.3")) return l.includes("flash") ? "glm-flash" : "glm";
	if (l.includes("deepseek") && l.includes("v4")) return "deepseek";
	if (l.includes("0gm")) return "0gm";
	return m;
}

function workspaceName(s: Json): string {
	const dir = String(s.workspaceRoot || s.cwd || "");
	if (isChatWorkspacePath(dir)) return "Chat";
	return dir.split(/[\\/]/).filter(Boolean).pop() ?? "Chat";
}

function top(map: Map<string, Bucket>): Array<[string, Bucket]> {
	return [...map].sort((a, b) => b[1].tokens - a[1].tokens);
}

function bump(map: Map<string, Bucket>, key: string, tokens: number) {
	const b = map.get(key) ?? { messages: 0, tokens: 0 };
	b.messages++;
	b.tokens += tokens;
	map.set(key, b);
}

export function computeUsageStats(
	ctx: SidecarContext,
	now = Date.now(),
): UsageStats {
	const today = new Date(now);
	const days: Day[] = [];
	for (let i = WINDOW - 1; i >= 0; i--) {
		const d = new Date(
			today.getFullYear(),
			today.getMonth(),
			today.getDate() - i,
		);
		days.push({
			date: dateKey(d),
			messages: 0,
			inputTokens: 0,
			outputTokens: 0,
			cost: 0,
			chats: 0,
			byModel: {},
		});
	}
	const index = new Map(days.map((d, i) => [d.date, i]));
	const models = new Map<string, Bucket>();
	const workspaces = new Map<string, Bucket>();
	const chats30 = new Set<string>();

	const sessions = (discoverChatSessions(ctx, 100_000) as Json[]).filter(
		(s) => {
			const env = ctx.liveSessions.get(String(s.sessionId))?.environmentId;
			return !env || env === "local";
		},
	);
	for (const s of sessions) {
		const id = String(s.sessionId);
		let messages: unknown[] | null = null;
		try {
			messages = readPersistedChatMessages(id);
		} catch {
			// corrupt file: skip
		}
		if (!Array.isArray(messages)) continue;
		const workspace = workspaceName(s);
		const dayChats = new Set<number>();
		for (const raw of messages) {
			const m = raw as Json | null;
			const metrics = m?.metrics as Json | undefined;
			if (m?.role !== "assistant" || !metrics || typeof metrics !== "object")
				continue;
			const ts = Number(m.ts);
			if (!Number.isFinite(ts) || ts <= 0) continue;
			const i = index.get(dateKey(new Date(ts)));
			if (i === undefined) continue;
			const input = parseU64Value(metrics.inputTokens) ?? 0;
			const output = parseU64Value(metrics.outputTokens) ?? 0;
			const day = days[i];
			day.messages++;
			day.inputTokens += input;
			day.outputTokens += output;
			day.cost += parseF64Value(metrics.cost) ?? 0;
			// metrics.inputTokens already includes cache reads
			const cache = Math.min(
				parseU64Value(metrics.cacheReadTokens) ?? 0,
				input,
			);
			const fam = modelFamily(
				(m.modelInfo as Json | undefined)?.id as string | undefined,
			);
			const b = day.byModel[fam] ?? { r: 0, i: 0, c: 0, o: 0 };
			day.byModel[fam] = b;
			b.r++;
			b.i += input - cache;
			b.c += cache;
			b.o += output;
			dayChats.add(i);
			if (i >= WINDOW - PERIOD) {
				const model = String(
					(m.modelInfo as Json | undefined)?.id || "Unknown",
				);
				bump(models, model, input + output);
				bump(workspaces, workspace, input + output);
				chats30.add(id);
			}
		}
		for (const i of dayChats) days[i].chats++;
	}

	return {
		generatedAt: now,
		days,
		models: top(models).map(([model, b]) => ({ model, ...b })),
		workspaces: top(workspaces)
			.slice(0, 5)
			.map(([name, b]) => ({ name, ...b })),
		chats30: chats30.size,
	};
}

let cache: { at: number; value: UsageStats } | undefined;

/** Command entry: 60s cache; `fresh` bypasses it. */
export function usageStats(ctx: SidecarContext, fresh = false): UsageStats {
	if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
	const value = computeUsageStats(ctx);
	cache = { at: Date.now(), value };
	return value;
}

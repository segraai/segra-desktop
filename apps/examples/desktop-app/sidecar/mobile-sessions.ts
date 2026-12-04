import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import {
	isChatWorkspacePath,
	resolveClineDataDir,
} from "@cline/shared/storage";
import {
	broadcastEvent,
	findSessionRuntimeBinding,
	resolveSidecarAskQuestion,
} from "./context";
import { discoverChatSessions } from "./session-data/discovery";
import { readSessionMessages } from "./session-data/messages";
import type { SidecarContext } from "./types";

type Action = "sessions" | "history" | "answer" | "send" | "stop";
type Json = Record<string, unknown>;

const PAGE = 50;
const MAX_TEXT = 20_000;
const OP_TTL = 24 * 3600_000;
const OP_MAX = 500;
const inflight = new Set<string>();

function fail(status: number, message: string): never {
	throw Object.assign(new Error(message), { status });
}

function str(body: Json, key: string, max = 200): string {
	const v = body[key];
	if (typeof v !== "string" || !v.trim() || v.length > max)
		fail(400, `Invalid ${key}.`);
	return v;
}

function iso(value: unknown): string {
	const n = Number(value);
	const d = new Date(Number.isFinite(n) && n > 0 ? n : String(value ?? ""));
	return Number.isNaN(d.getTime())
		? new Date(0).toISOString()
		: d.toISOString();
}

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((b) => {
			const block = b as Json | null;
			if (block?.type === "text" && typeof block.text === "string")
				return block.text;
			if (block?.type === "tool_use" || block?.type === "tool-call")
				return `[tool: ${String(block.name ?? block.toolName ?? "")}]`;
			return "";
		})
		.filter(Boolean)
		.join("\n");
}

function opsFile() {
	return join(resolveClineDataDir(), "mobile-companion", "operations.json");
}

function readOps(file: string): Record<string, number> {
	try {
		const raw = JSON.parse(readFileSync(file, "utf8")) as Record<
			string,
			number
		>;
		const cutoff = Date.now() - OP_TTL;
		return Object.fromEntries(
			Object.entries(raw).filter(
				([, t]) => typeof t === "number" && t > cutoff,
			),
		);
	} catch {
		return {};
	}
}

function recordOp(file: string, key: string) {
	const ops = readOps(file);
	ops[key] = Date.now();
	const kept = Object.entries(ops)
		.sort((a, b) => b[1] - a[1])
		.slice(0, OP_MAX);
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	const tmp = `${file}.${process.pid}.tmp`;
	writeFileSync(tmp, JSON.stringify(Object.fromEntries(kept)), { mode: 0o600 });
	renameSync(tmp, file);
}

async function once(
	file: string,
	deviceId: string,
	action: Action,
	body: Json,
	run: () => Promise<void>,
) {
	const opId = body.operationId;
	if (typeof opId !== "string" || opId.length < 8 || opId.length > 100)
		fail(400, "Invalid operationId.");
	const key = `${deviceId}:${action}:${opId}`;
	if (inflight.has(key) || key in readOps(file))
		return { ok: true, duplicate: true };
	inflight.add(key);
	try {
		await run();
		recordOp(file, key);
	} finally {
		inflight.delete(key);
	}
	return { ok: true, duplicate: false };
}

function localSession(ctx: SidecarContext, sessionId: string) {
	const found = (discoverChatSessions(ctx, 300) as Json[]).find(
		(s) => s.sessionId === sessionId,
	);
	// Remote (ssh) sessions are never exposed to the phone.
	const live = ctx.liveSessions.get(sessionId);
	if (!found || (live?.environmentId && live.environmentId !== "local"))
		fail(404, "Session not found.");
	return found;
}

function pendingFor(ctx: SidecarContext, sessionId: string) {
	return {
		questions: [...ctx.pendingQuestions.values()]
			.filter((q) => q.item.sessionId === sessionId)
			.map((q) => q.item),
		approval: [...ctx.pendingApprovals.values()].some(
			(a) => a.item.sessionId === sessionId,
		),
	};
}

function statusOf(ctx: SidecarContext, s: Json): string {
	const id = String(s.sessionId);
	const p = pendingFor(ctx, id);
	if (p.questions.length) return "waiting_for_you";
	if (p.approval) return "approval_needed_on_desktop";
	const live = ctx.liveSessions.get(id);
	const status = String(live?.status ?? s.status ?? "");
	if (live?.busy || status === "running") return "running";
	// Stored "failed" is set when a session host exits (exit code 1), not a real failure; the desktop ignores it too.
	const liveStatus = String(live?.status ?? "");
	if (liveStatus === "error" || liveStatus === "failed") return "failed";
	return live ? "idle" : "completed";
}

let accountCache: { at: number; value: Json | null } | undefined;

// Only credits and status ever reach the phone; null when signed out or unreachable.
async function phoneAccount(): Promise<Json | null> {
	if (accountCache && Date.now() - accountCache.at < 30_000)
		return accountCache.value;
	let value: Json | null = null;
	try {
		const { fetchSegraAccount } = await import("./segra-account");
		const a = (await fetchSegraAccount()).account as Json | null;
		const status = a?.status;
		if (
			typeof a?.credits === "number" &&
			Number.isFinite(a.credits) &&
			(status === "ok" || status === "setting_up" || status === "empty")
		)
			value = { credits: a.credits, status };
	} catch {
		// account stays null
	}
	accountCache = { at: Date.now(), value };
	return value;
}

export async function handleMobileSessionRequest(
	ctx: SidecarContext,
	action: Action,
	body: Json,
	deviceId: string,
	file: string = opsFile(),
): Promise<unknown> {
	if (action === "sessions") {
		const sessions = (discoverChatSessions(ctx, 100) as Json[])
			.filter((s) => {
				const env = ctx.liveSessions.get(String(s.sessionId))?.environmentId;
				return !env || env === "local";
			})
			.map((s) => {
				const dir = String(s.workspaceRoot || s.cwd || "");
				const meta = (s.metadata ?? {}) as Json;
				return {
					id: String(s.sessionId),
					title: String(meta.title || s.prompt || "Untitled").slice(0, 200),
					workspace: isChatWorkspacePath(dir)
						? "Chat"
						: (dir.split(/[\\/]/).filter(Boolean).pop() ?? ""),
					status: statusOf(ctx, s),
					updatedAt: iso(s.endedAt ?? s.startedAt),
					lastActivityAt: iso(s.lastActivityAt || s.endedAt || s.startedAt),
				};
			});
		return {
			desktop: { name: hostname() },
			account: await phoneAccount(),
			sessions,
		};
	}

	const sessionId = str(body, "sessionId");
	const session = localSession(ctx, sessionId);

	if (action === "history") {
		const all = (await readSessionMessages(ctx, sessionId, 800)) as Json[];
		let end = all.length;
		if (body.before !== undefined) {
			const before = Number(body.before);
			if (!Number.isInteger(before) || before < 0) fail(400, "Invalid before.");
			end = Math.min(before, all.length);
		}
		const start = Math.max(0, end - PAGE);
		const messages = all
			.slice(start, end)
			.map((m) => ({ role: String(m.role), content: textOf(m.content) }))
			.filter((m) => m.content.trim());
		const status = statusOf(ctx, session);
		let runId: string | null = null;
		if (status === "running") {
			try {
				const binding = await findSessionRuntimeBinding(ctx, sessionId);
				const reply = await binding?.hubClient.command(
					"run.active_turn",
					{ sessionId },
					sessionId,
				);
				const id = reply?.ok ? reply.payload?.runId : undefined;
				runId = typeof id === "string" && id ? id : null;
			} catch {
				// Older daemon without run.active_turn: the phone just cannot stop.
			}
		}
		return {
			runId,
			status,
			messages,
			questions: pendingFor(ctx, sessionId).questions.map((q) => ({
				id: q.requestId,
				question: q.question,
			})),
			...(start > 0 ? { nextBefore: start } : {}),
		};
	}

	if (action === "answer") {
		const requestId = str(body, "requestId");
		const answer = str(body, "answer", MAX_TEXT).trim();
		return once(file, deviceId, action, body, async () => {
			const pending = ctx.pendingQuestions.get(requestId);
			if (
				pending?.item.sessionId !== sessionId ||
				!resolveSidecarAskQuestion(ctx, requestId, answer)
			)
				fail(409, "That question is no longer waiting.");
			broadcastEvent(ctx, "ask_question_answered", { requestId });
		});
	}

	if (action === "send") {
		const text = str(body, "text", MAX_TEXT).trim();
		return once(file, deviceId, action, body, async () => {
			const { handleChatSessionCommand } = await import("./chat-session");
			if (!ctx.liveSessions.has(sessionId))
				await handleChatSessionCommand(ctx, { action: "attach", sessionId });
			// An idle send resolves only when the whole turn ends; the phone learns the outcome by refreshing.
			handleChatSessionCommand(ctx, {
				action: "send",
				sessionId,
				prompt: text,
			}).catch((error) =>
				ctx.logger?.error?.("Phone follow-up failed", { sessionId, error }),
			);
		});
	}

	const runId = str(body, "runId");
	return once(file, deviceId, "stop", body, async () => {
		const binding = await findSessionRuntimeBinding(ctx, sessionId);
		if (!binding) fail(404, "Session not found.");
		const reply = await binding.hubClient.command(
			"run.abort_if_current",
			{ sessionId, runId },
			sessionId,
		);
		if (reply.ok) return;
		const code = reply.error?.code;
		if (code === "stale_run")
			fail(409, "The run has already changed. Refresh.");
		if (code === "unsupported_command" || code === "not_implemented")
			fail(409, "Update Segra Desktop to stop runs from your phone.");
		throw new Error(reply.error?.message ?? "Could not stop the run.");
	});
}

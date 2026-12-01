/**
 * Segra (segra.ai): private chat on TEE-attested models.
 *
 * The configured API key is a Segra key (`sk-segra-…`). It never reaches a
 * model provider. Before each model call this fetch trades it for a
 * short-lived provider session (`POST {baseUrl}/session`), then sends the
 * request straight to that provider's endpoint, so prompts and code never pass
 * through Segra's server. Sessions are cached per model until shortly before
 * they expire. The server only does sign-in and billing: before the first
 * prompt goes to a provider, this computer checks the provider itself (its 0G
 * registration and hardware attestation, segra-attest.ts) and refuses to send
 * anything if it doesn't pass. After each response the reply's TEE signature
 * is checked against the key that check attested (segra-verify.ts), and the
 * token counts and check result (never content) are reported to
 * `POST {baseUrl}/usage`.
 */

import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import {
	getSegraAttestation,
	type QuoteVerifier,
	type SegraAttestation,
} from "./segra-attest";
import {
	recordSegraVerification,
	type SegraVerificationStatus,
	sha256Hex,
	verifySegraReply,
} from "./segra-verify";

export const SEGRA_PROVIDER_ID = "segra";
// The deployed Segra server. SEGRA_BASE_URL overrides it: `bun run dev` in the desktop app
// sets it to a local Segra server (`npm run dev` in segra-web), and it can point at staging.
export const SEGRA_DEFAULT_BASE_URL =
	(typeof process !== "undefined"
		? process.env?.SEGRA_BASE_URL?.trim()
		: undefined) || "https://web.segra.ai/api/app/v1";

const SESSION_RENEW_MARGIN_MS = 60_000;
const REBALANCE_POLL_MS = 10_000;
const REBALANCE_RESEND_MS = 30_000;
const REBALANCE_MAX_WAIT_MS = 10 * 60_000;

/**
 * The 0G provider's "insufficient balance" rejection. Keep in sync with
 * `isProviderBalanceFailure` in the desktop app's webview
 * (hooks/chat-session/helpers.ts), which can't import from this package.
 */
export function isProviderBalanceFailure(description: string): boolean {
	return (
		/insufficient balance/i.test(description) &&
		/locked balance|0g-compute-cli|transfer-fund|\b0G\b/i.test(description)
	);
}

const sleep = (ms: number, signal?: AbortSignal) =>
	new Promise<void>((resolve) => {
		const done = () => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal?.addEventListener("abort", done, { once: true });
	});

/**
 * Waits for the Segra server to move credits to the model in use. Polls `/me`
 * every 10 s: true when a resend is worth trying (not rebalancing, credits
 * left, at most one try per 30 s since `lastTry`); false when truly out of
 * credits, past `deadline`, or when the request is aborted.
 */
async function waitForRebalance(
	baseFetch: typeof fetch,
	baseUrl: string,
	apiKey: string,
	signal: AbortSignal,
	lastTry: number,
	deadline: number,
): Promise<boolean> {
	for (;;) {
		const me = (await baseFetch(`${baseUrl}/me`, {
			headers: { authorization: `Bearer ${apiKey}` },
			signal,
		})
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null)) as {
			credits?: number;
			rebalancing?: boolean;
		} | null;
		if (signal.aborted) return false;
		if (me && typeof me.credits === "number" && !me.rebalancing) {
			if (me.credits <= 0) return false;
			if (Date.now() - lastTry >= REBALANCE_RESEND_MS) return true;
		}
		if (Date.now() >= deadline) return false;
		await sleep(REBALANCE_POLL_MS, signal);
	}
}

interface SegraSession {
	provider: string;
	endpoint: string;
	model: string;
	token: string;
	expiresAt: number;
}

type FetchWithOptionalPreconnect = typeof fetch & {
	preconnect?: (...args: unknown[]) => unknown;
};

const sessions = new Map<string, Promise<SegraSession>>();

class SegraSessionError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
	}
}

function trimTrailingSlashes(value: string): string {
	return value.replace(/\/+$/, "");
}

function bearer(headers: Headers): string {
	const value = headers.get("authorization") ?? "";
	return value.toLowerCase().startsWith("bearer ") ? value.slice(7).trim() : "";
}

// OpenAI-style error body, so the AI SDK surfaces the message as-is.
function errorResponse(status: number, message: string): Response {
	return new Response(
		JSON.stringify({ error: { message, type: "segra_error", code: status } }),
		{ status, headers: { "content-type": "application/json" } },
	);
}

async function mintSession(
	baseFetch: typeof fetch,
	baseUrl: string,
	apiKey: string,
	model: string,
): Promise<SegraSession> {
	const response = await baseFetch(`${baseUrl}/session`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${apiKey}`,
			"content-type": "application/json",
		},
		body: JSON.stringify({ model }),
	});
	const body = (await response.json().catch(() => ({}))) as Partial<
		SegraSession & { error: string }
	>;
	if (body.error) {
		throw new SegraSessionError(
			body.error,
			response.ok ? 502 : response.status,
		);
	}
	if (!response.ok || !body.endpoint || !body.token) {
		// Usually a wrong Base URL: e.g. a website that answers every path with HTML.
		throw new SegraSessionError(
			`${baseUrl} is not a Segra server (HTTP ${response.status} from /session). Check the Base URL in the Segra provider settings.`,
			502,
		);
	}
	return body as SegraSession;
}

function getSession(
	baseFetch: typeof fetch,
	baseUrl: string,
	apiKey: string,
	model: string,
	renew: boolean,
): Promise<SegraSession> {
	const cacheKey = `${baseUrl}\n${apiKey}\n${model}`;
	const cached = sessions.get(cacheKey);
	if (cached && !renew) {
		return cached.then((session) =>
			session.expiresAt - SESSION_RENEW_MARGIN_MS > Date.now()
				? session
				: getSession(baseFetch, baseUrl, apiKey, model, true),
		);
	}
	const pending = mintSession(baseFetch, baseUrl, apiKey, model);
	sessions.set(cacheKey, pending);
	pending.catch(() => {
		if (sessions.get(cacheKey) === pending) sessions.delete(cacheKey);
	});
	return pending;
}

interface Usage {
	inputTokens: number;
	outputTokens: number;
}

function readUsage(payload: unknown): Usage | undefined {
	const usage = (payload as { usage?: Record<string, unknown> } | null)?.usage;
	if (!usage || typeof usage !== "object") return undefined;
	const input = usage.prompt_tokens;
	const output = usage.completion_tokens;
	if (typeof input !== "number" && typeof output !== "number") return undefined;
	return {
		inputTokens: typeof input === "number" ? input : 0,
		outputTokens: typeof output === "number" ? output : 0,
	};
}

// Finds the final usage in an SSE stream (`stream_options.include_usage`) or a
// JSON body, and hashes the raw bytes for the signature check.
async function collectUsage(
	body: ReadableStream<Uint8Array>,
	isStream: boolean,
): Promise<{ usage: Usage | undefined; responseSha256: string }> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	const hash = sha256.create();
	let buffered = "";
	let usage: Usage | undefined;
	const scan = (line: string) => {
		const data = line.startsWith("data:") ? line.slice(5).trim() : "";
		if (!data || data === "[DONE]") return;
		try {
			usage = readUsage(JSON.parse(data)) ?? usage;
		} catch {
			// Not JSON; ignore.
		}
	};
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		hash.update(value);
		buffered += decoder.decode(value, { stream: true });
		if (!isStream) continue;
		const lines = buffered.split("\n");
		buffered = lines.pop() ?? "";
		for (const line of lines) scan(line.trim());
	}
	buffered += decoder.decode();
	const responseSha256 = bytesToHex(hash.digest());
	if (!isStream) {
		try {
			return { usage: readUsage(JSON.parse(buffered)), responseSha256 };
		} catch {
			return { usage: undefined, responseSha256 };
		}
	}
	scan(buffered.trim());
	return { usage, responseSha256 };
}

function reportUsage(
	baseFetch: typeof fetch,
	baseUrl: string,
	apiKey: string,
	session: SegraSession,
	chatId: string | null,
	usage: Usage,
	verification: SegraVerificationStatus,
): Promise<unknown> {
	return baseFetch(`${baseUrl}/usage`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${apiKey}`,
			"content-type": "application/json",
		},
		body: JSON.stringify({
			provider: session.provider,
			model: session.model,
			chatId,
			inputTokens: usage.inputTokens,
			outputTokens: usage.outputTokens,
			verification,
		}),
	}).catch(() => undefined);
}

function withModel(body: string, model: string): string {
	try {
		return JSON.stringify({ ...(JSON.parse(body) as object), model });
	} catch {
		return body;
	}
}

function readModel(body: string): string | undefined {
	try {
		const model = (JSON.parse(body) as { model?: unknown }).model;
		return typeof model === "string" && model ? model : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Mints a session for `model` and checks its provider on this computer (the
 * app's "Verifying privacy" step before a chat's first message). The result is
 * recorded, so the hub's own check before sending reuses a pass. Throws the
 * server's message when no session can be minted (signed out, no credits…).
 */
export async function checkSegraProvider(input: {
	apiKey: string;
	model: string;
	baseUrl?: string;
	fetch?: typeof fetch;
}): Promise<SegraAttestation> {
	const baseFetch = input.fetch ?? fetch;
	const baseUrl = trimTrailingSlashes(
		input.baseUrl?.trim() || SEGRA_DEFAULT_BASE_URL,
	);
	const session = await getSession(
		baseFetch,
		baseUrl,
		input.apiKey,
		input.model,
		false,
	);
	return getSegraAttestation({
		fetch: baseFetch,
		provider: session.provider,
		endpoint: session.endpoint,
		model: session.model,
	});
}

export function createSegraFetch(
	baseFetch: typeof fetch,
	configuredBaseUrl: string | undefined,
	options: {
		verifyQuote?: QuoteVerifier;
		/** Called with true while a request waits for credits to be moved to its model, false after. */
		onStatus?: (status: { rebalancing: boolean }) => void;
	} = {},
): typeof fetch {
	const baseUrl = trimTrailingSlashes(
		configuredBaseUrl?.trim() || SEGRA_DEFAULT_BASE_URL,
	);

	const segraFetch = (async (input, init) => {
		const request = new Request(input, init);
		if (!request.url.startsWith(`${baseUrl}/`) || request.method !== "POST") {
			return baseFetch(input, init);
		}
		const body = await request.text();
		const model = readModel(body);
		const apiKey = bearer(request.headers);
		// Only model calls (JSON bodies naming a model) go to the provider.
		if (!model) {
			return baseFetch(request.url, {
				method: request.method,
				headers: request.headers,
				body,
				signal: request.signal,
			});
		}
		if (!apiKey) {
			return errorResponse(
				401,
				"Add your Segra API key in the Segra provider settings. Create one at segra.ai under API keys.",
			);
		}

		const path = request.url.slice(baseUrl.length);
		const send = async (renew: boolean) => {
			const session = await getSession(
				baseFetch,
				baseUrl,
				apiKey,
				model,
				renew,
			);
			// Checked on this computer, never taken from the Segra server.
			const attestation = await getSegraAttestation({
				fetch: baseFetch,
				provider: session.provider,
				endpoint: session.endpoint,
				model: session.model,
				verifyQuote: options.verifyQuote,
			});
			if (!attestation.trusted || !attestation.responseSigner) {
				throw new SegraSessionError(
					`Segra Desktop didn't send your message: it couldn't confirm that this provider runs the model inside secure hardware. ${attestation.verdict}`,
					502,
				);
			}
			const headers = new Headers(request.headers);
			headers.set("authorization", `Bearer ${session.token}`);
			// The server may resolve an alias ("default") to a concrete model.
			const providerBody =
				session.model && session.model !== model
					? withModel(body, session.model)
					: body;
			const response = await baseFetch(
				`${trimTrailingSlashes(session.endpoint)}${path}`,
				{ method: "POST", headers, body: providerBody, signal: request.signal },
			);
			return {
				session,
				response,
				sentBody: providerBody,
				signer: attestation.responseSigner,
			};
		};

		let sent: Awaited<ReturnType<typeof send>>;
		try {
			sent = await send(false);
			// A token can be rejected before its stated expiry; renew once.
			if (sent.response.status === 401) sent = await send(true);
		} catch (error) {
			if (error instanceof SegraSessionError) {
				return errorResponse(error.status, error.message);
			}
			throw error;
		}

		// The model ran dry: the server is moving credits to it, so wait and resend
		// (the rejection comes before any output) instead of failing the run.
		const isBalanceFailure = async (r: Response) =>
			!r.ok && isProviderBalanceFailure(await r.clone().text().catch(() => ""));
		if (await isBalanceFailure(sent.response)) {
			const original = sent.response;
			const deadline = Date.now() + REBALANCE_MAX_WAIT_MS;
			options.onStatus?.({ rebalancing: true });
			try {
				for (;;) {
					const lastTry = Date.now();
					if (
						!(await waitForRebalance(
							baseFetch,
							baseUrl,
							apiKey,
							request.signal,
							lastTry,
							deadline,
						))
					) {
						return original;
					}
					try {
						sent = await send(true);
					} catch (error) {
						if (error instanceof SegraSessionError) {
							return errorResponse(error.status, error.message);
						}
						throw error;
					}
					if (!(await isBalanceFailure(sent.response))) break;
				}
			} finally {
				options.onStatus?.({ rebalancing: false });
			}
		}

		const { session, response, sentBody, signer } = sent;
		if (!response.ok || !response.body) return response;
		const isStream = (response.headers.get("content-type") ?? "").includes(
			"text/event-stream",
		);
		const chatId = response.headers.get("zg-res-key");
		const requestSha256 = sha256Hex(sentBody);
		const [forCaller, forUsage] = response.body.tee();
		void collectUsage(forUsage, isStream)
			.then(async ({ usage, responseSha256 }) => {
				const verification = await verifySegraReply({
					fetch: baseFetch,
					endpoint: session.endpoint,
					chatId,
					model: session.model,
					provider: session.provider,
					expectedSigner: signer,
					requestSha256,
					responseSha256,
				});
				await recordSegraVerification(verification);
				if (usage) {
					await reportUsage(
						baseFetch,
						baseUrl,
						apiKey,
						session,
						chatId,
						usage,
						verification.status,
					);
				}
			})
			.catch(() => undefined);
		return new Response(forCaller, {
			status: response.status,
			statusText: response.statusText,
			headers: response.headers,
		});
	}) as typeof fetch;

	const baseWithPreconnect = baseFetch as FetchWithOptionalPreconnect;
	(segraFetch as FetchWithOptionalPreconnect).preconnect =
		typeof baseWithPreconnect.preconnect === "function"
			? baseWithPreconnect.preconnect.bind(baseFetch)
			: () => undefined;
	return segraFetch;
}

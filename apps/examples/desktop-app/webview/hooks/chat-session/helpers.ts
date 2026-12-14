import {
	createSessionId,
	type GeneratedMedia,
	isGeneratedMedia,
	type ProviderAuthInfo,
} from "@cline/shared/browser";
import type {
	ChatMessage,
	ChatSessionConfig,
	ChatSessionStatus,
} from "@/lib/chat-schema";
import { isGitHubRepositoryUrl } from "@/lib/cloud-repositories";
import { normalizeProviderId } from "@/lib/provider-id";
import type { SessionHistoryStatus } from "@/lib/session-history";
import { OAUTH_MANAGED_PROVIDERS } from "./constants";

type RpcMessageLike = {
	metadata?: { displayOnly?: boolean };
	role?: string;
	content?: unknown;
};

export function makeId(prefix: string): string {
	return createSessionId(`${prefix}_`);
}

function stringifyRpcMessageContent(content: unknown): string {
	if (typeof content === "string") {
		return content;
	}
	if (Array.isArray(content)) {
		const parts: string[] = [];
		for (const block of content) {
			if (typeof block === "string") {
				if (block.trim()) {
					parts.push(block);
				}
				continue;
			}
			if (!block || typeof block !== "object") {
				continue;
			}
			const obj = block as Record<string, unknown>;
			const text = obj.text;
			if (typeof text === "string" && text.trim()) {
				parts.push(text);
			}
		}
		return parts.join("\n");
	}
	if (content && typeof content === "object") {
		const obj = content as Record<string, unknown>;
		const text = obj.text;
		if (typeof text === "string") {
			return text;
		}
	}
	return "";
}

export function extractAssistantTextFromRpcMessages(messages: unknown): string {
	return extractAssistantTurnDataFromRpcMessages(messages).text;
}

export function extractAssistantTurnDataFromRpcMessages(messages: unknown): {
	text: string;
	reasoning: string;
	reasoningRedacted: boolean;
	images: Array<{ data: string; mediaType: string }>;
	media: GeneratedMedia[];
} {
	if (!Array.isArray(messages)) {
		return {
			text: "",
			reasoning: "",
			reasoningRedacted: false,
			images: [],
			media: [],
		};
	}
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		const message = messages[i] as RpcMessageLike;
		if (
			message?.role !== "assistant" ||
			message.metadata?.displayOnly === true
		) {
			continue;
		}
		const reasoningParts: string[] = [];
		const images: Array<{ data: string; mediaType: string }> = [];
		const media: GeneratedMedia[] = [];
		let reasoningRedacted = false;
		if (Array.isArray(message.content)) {
			for (const block of message.content) {
				if (!block || typeof block !== "object") {
					continue;
				}
				const obj = block as Record<string, unknown>;
				if (obj.type === "thinking") {
					const thinking =
						typeof obj.thinking === "string" ? obj.thinking.trim() : "";
					if (thinking) {
						reasoningParts.push(thinking);
					}
					continue;
				}
				if (obj.type === "redacted_thinking") {
					reasoningRedacted = true;
					continue;
				}
				if (
					obj.type === "image" &&
					typeof obj.data === "string" &&
					typeof obj.mediaType === "string"
				) {
					images.push({ data: obj.data, mediaType: obj.mediaType });
					continue;
				}
				if (obj.type === "media" && isGeneratedMedia(obj.media)) {
					media.push(obj.media);
				}
			}
		}
		return {
			text: stringifyRpcMessageContent(message.content).trim(),
			reasoning: reasoningParts.join("\n").trim(),
			reasoningRedacted,
			images,
			media,
		};
	}
	return {
		text: "",
		reasoning: "",
		reasoningRedacted: false,
		images: [],
		media: [],
	};
}

export function buildToolPayloadString(options: {
	toolName: string;
	input: unknown;
	output: unknown;
	error?: string;
}): string {
	const { toolName, input, output, error } = options;
	return JSON.stringify({
		toolName,
		input,
		result: error ? error : output,
		isError: Boolean(error),
	});
}

export function normalizeRuntimeConfig(
	config: ChatSessionConfig,
): ChatSessionConfig {
	const normalizedWorkspaceRoot = config.workspaceRoot.trim();
	const normalizedCwd = (config.cwd?.trim() || normalizedWorkspaceRoot).trim();
	const executionTarget = config.executionTarget ?? "local";
	const repoUrl = config.repoUrl?.trim();
	const branch = config.branch?.trim();
	const thinking = config.reasoningEffort ? true : config.thinking;
	return {
		...config,
		executionTarget,
		repoUrl: executionTarget === "cloud" ? repoUrl : undefined,
		branch: executionTarget === "cloud" ? branch || undefined : undefined,
		workspaceRoot: normalizedWorkspaceRoot,
		cwd: normalizedCwd || normalizedWorkspaceRoot,
		thinking,
		reasoningEffort: thinking === false ? undefined : config.reasoningEffort,
	};
}

/** Maps cloud runtime statuses to chat UI statuses without guessing unknowns. */
export function mapCloudRuntimeStatus(
	status: string | undefined,
): ChatSessionStatus | null {
	switch (status) {
		case "provisioning":
			return "starting";
		case "failed":
		case "error":
			return "failed";
		case "aborted":
		case "cancelled":
			return "cancelled";
		case "running":
		case "pending":
			return "running";
		case "idle":
		case "ready":
		case "active":
			return "idle";
		case "completed":
		case "expired":
			return "completed";
		default:
			return null;
	}
}

function matchingProviderAuth(
	providerId: string,
	auth: ProviderAuthInfo | undefined,
): ProviderAuthInfo | undefined {
	return auth &&
		normalizeProviderId(auth.providerId) === normalizeProviderId(providerId)
		? auth
		: undefined;
}

export function resolveCredentialError(
	config: ChatSessionConfig,
	options?: { hasActiveSession?: boolean },
): string | null {
	if (config.executionTarget === "cloud") {
		if (config.provider.trim().toLowerCase() !== "cline") {
			return "Cloud sessions require the Cline provider.";
		}
		// Sends into an existing cloud session need no repo URL — the sandbox
		// was already provisioned with one.
		if (options?.hasActiveSession) {
			return null;
		}
		const repoUrl = config.repoUrl?.trim() ?? "";
		if (!repoUrl) {
			return "Select a GitHub repository before starting a cloud session.";
		}
		// The picker validates as-you-type, but config accepts any keystroke —
		// re-validate here so a half-typed URL can't reach the create call.
		if (!isGitHubRepositoryUrl(repoUrl)) {
			return "Enter a valid HTTPS GitHub repository URL (https://github.com/owner/repo).";
		}
		return null;
	}
	const providerId = config.provider.trim().toLowerCase();
	if (!providerId) {
		return "Provider is required before starting a chat session.";
	}
	if (OAUTH_MANAGED_PROVIDERS.has(providerId)) {
		return null;
	}
	// OAuth and local-auth providers (Claude Code, Codex CLI) keep their
	// credentials outside the webview config and never read an API key.
	const auth = matchingProviderAuth(config.provider, config.providerAuth);
	// Missing or stale catalog facts mean auth is unknown. Let the host
	// validate credentials instead of assuming this provider uses an API key.
	if (!auth) return null;
	const capabilities = auth.capabilities;
	if (capabilities?.includes("oauth") || capabilities?.includes("local-auth")) {
		return null;
	}
	// Local inference servers and cloud-credential providers declare the key
	// optional in their provider metadata; the endpoint's own auth error is
	// authoritative for them.
	if (auth.apiKeyOptional) {
		return null;
	}
	if (config.apiKey.trim().length > 0) {
		return null;
	}
	return `Missing API key for provider "${config.provider}". Add credentials in Settings, or switch providers.`;
}

/**
 * Where to send the user after a credential-looking turn failure. Local-auth
 * providers (Claude Code, Codex CLI, OpenCode) borrow their login from a CLI
 * on this machine, so Settings → Providers has nothing to fix — e.g. Claude
 * Code's "OAuth session expired and could not be refreshed" needs a fresh
 * sign-in in the `claude` CLI itself.
 */
export function resolveCredentialFailureHint(
	providerId: string,
	auth?: ProviderAuthInfo,
): string {
	const providerAuth = matchingProviderAuth(providerId, auth);
	const cli = providerAuth?.localCli;
	if (cli) {
		return `Sign in again with the \`${cli.command}\` CLI in a terminal, then try again.`;
	}
	if (normalizeProviderId(providerId) === "cline") {
		return "Sign in to Cline again in Settings → Account, then try again.";
	}
	if (normalizeProviderId(providerId) === "segra") {
		return "Sign in to Segra again in Settings → Providers → Segra, then try again.";
	}
	// Built-in local models have no credentials: point at their settings.
	if (normalizeProviderId(providerId) === "segra-local") {
		return "Check the model in Settings → Providers → On this computer, then try again.";
	}
	if (!providerAuth) {
		return "Sign in again using your provider's authentication method, then try again.";
	}
	return "Check your model connection in Settings → Providers (or sign in with Segra), then try again.";
}

export type SegraBillingFailure = {
	kind: "pro" | "waitlist" | "setting_up" | "out_of_credits";
	/** The button label, or null when the message itself says what to do. */
	label: string | null;
	/** Where the button goes: the link the Segra server put in the message. */
	url: string | null;
};

/** What a provider's "insufficient balance" rejection is shown as. */
export const OUT_OF_CREDITS_MESSAGE = "You're out of credits for this model.";

/**
 * The model has no money: the 0G provider's raw "insufficient balance"
 * rejection (never shown), or the Segra server's 409 for an unfunded model.
 */
export function isProviderBalanceFailure(description: string): boolean {
	return (
		/no credits ready/i.test(description) ||
		(/insufficient balance/i.test(description) &&
			/locked balance|0g-compute-cli|transfer-fund|\b0G\b/i.test(description))
	);
}

function linkAfter(description: string, pattern: RegExp): string | null {
	const match = description.match(pattern);
	return match?.[1] ? match[1].replace(/[.,;:)]+$/, "") : null;
}

/**
 * Recognizes the Segra server's account answers (lib/zg/pro-requests.ts and
 * waitlist.ts in the Segra web app): used-up free credits (402) or a Pro
 * model on a free account (403), both linking to the website's /pro page;
 * no account yet (409 waitlist); a model still being set up (409). Returns
 * null for anything else.
 */
export function segraBillingFailure(
	description: string,
): SegraBillingFailure | null {
	if (description.includes(OUT_OF_CREDITS_MESSAGE)) {
		return { kind: "out_of_credits", label: null, url: null };
	}
	const pro = linkAfter(description, /(https?:\/\/\S+\/pro)(?![\w/-])/i);
	if (pro) return { kind: "pro", label: "Try Pro", url: pro };
	if (/priority waitlist/i.test(description)) {
		return {
			kind: "waitlist",
			label: "Join the waitlist",
			url: linkAfter(description, /(https?:\/\/\S+\/waitlist)/i),
		};
	}
	if (/(Setting up|Topping up) .*Try again in a minute/i.test(description)) {
		return { kind: "setting_up", label: null, url: null };
	}
	return null;
}

/**
 * Whether a failure message describes a credential problem. Deliberately
 * avoids matching a bare "token": provider failures like "maximum context
 * tokens exceeded" or rate-limit messages are not credential problems and
 * must not point users at their provider settings.
 */
export function isCredentialFailure(description: string): boolean {
	// Segra's balance, Pro and waitlist answers (402/403/409) are not sign-in
	// problems; they get their own action instead.
	if (segraBillingFailure(description)) return false;
	return /unauthorized|401|403|forbidden|api key|credential|authenticat|sign in|auth token|access token|invalid token|expired token|token expired|session expired|not logged in|\/login/i.test(
		description,
	);
}

/**
 * The in-app action that fixes a credential failure for `providerId`, or null
 * when there is none to offer (local-auth providers are fixed in their CLI).
 * Cline goes to the Account page: Settings → Providers keeps reporting a
 * stale OAuth token as "signed in", while the Account page verifies it against
 * the API and offers to sign in again.
 */
export function resolveCredentialFailureAction(
	providerId: string,
	auth?: ProviderAuthInfo,
): { label: string; target: "account" | "models" } | null {
	if (normalizeProviderId(providerId) === "cline") {
		return { label: "Sign in to Cline", target: "account" };
	}
	if (normalizeProviderId(providerId) === "segra") {
		return { label: "Sign in to Segra", target: "models" };
	}
	const providerAuth = matchingProviderAuth(providerId, auth);
	if (!providerAuth || providerAuth.localCli) {
		return null;
	}
	return { label: "Open API providers", target: "models" };
}

/** Keep auth facts for error rendering even when there is no in-app fix action. */
export function credentialFailureMeta(
	providerId: string,
	auth?: ProviderAuthInfo,
): ChatMessage["meta"] | undefined {
	return {
		reason: "credentials",
		providerId,
		providerAuth: matchingProviderAuth(providerId, auth),
	};
}

function mapHistoryStatusToChatStatus(
	status: SessionHistoryStatus,
): ChatSessionStatus {
	switch (status) {
		case "running":
			return "running";
		case "completed":
			return "completed";
		case "failed":
			return "failed";
		case "cancelled":
			return "cancelled";
		default:
			return "idle";
	}
}

export function inferHydratedChatStatus(
	fallback: SessionHistoryStatus,
	messages: ChatMessage[],
): ChatSessionStatus {
	if (fallback === "failed") {
		return "failed";
	}
	if (fallback === "cancelled") {
		return "cancelled";
	}
	const meaningfulMessages = messages.filter((message) => {
		if (message.role !== "user" && message.role !== "assistant") {
			return false;
		}
		return message.content.trim().length > 0;
	});
	if (meaningfulMessages.length === 0) {
		return mapHistoryStatusToChatStatus(fallback);
	}
	if (fallback === "running") {
		const lastMeaningful = meaningfulMessages[meaningfulMessages.length - 1];
		if (lastMeaningful?.role === "assistant") {
			return "completed";
		}
	}
	return mapHistoryStatusToChatStatus(fallback);
}

/**
 * The session record's status mapped verbatim — no transcript inference. For
 * callers observing a session whose record is actively maintained by the
 * executing host (the stale-stream poll), the record is the authority;
 * inferHydratedChatStatus's stale-record heuristic would misread a mid-run
 * snapshot that happens to end on assistant narration as a finished session.
 */
export function mapSessionRecordStatus(
	status: SessionHistoryStatus,
): ChatSessionStatus {
	return mapHistoryStatusToChatStatus(status);
}

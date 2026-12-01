"use client";

import { RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { desktopClient, openExternalUrl } from "@/lib/desktop-client";
import { openSettingsSection } from "@/lib/privacy";
import { subscribeToProviderCatalogInvalidation } from "@/lib/provider-model-catalog";
import { cn } from "@/lib/utils";

// `GET {segra}/me`, as relayed by the sidecar's `segra_account` command. Every
// Segra account has its own wallet and a balance in credits.
export type SegraAccount = {
	billing?: "wallet";
	userId: string;
	tier?: "free" | "paid";
	credits: number;
	status: "ok" | "setting_up" | "empty";
	/** The server is moving credits to the model in use (about 1-3 minutes). */
	rebalancing?: boolean;
	/** Present only for accounts enabled for Segra's document OCR model. */
	ocr?: {
		model: string;
		status: "ready" | "setting_up" | "empty";
		credits: number;
	};
};

const REFRESH_MS = 30_000;
// While a chat runs, credits move between models in the background.
const RUNNING_REFRESH_MS = 10_000;
const AFTER_TURN_MS = 3_000;

export const PRICING_NOTE =
	"Each message uses a small amount of your balance. The amount depends on the model, how long the conversation is, and current network rates.";

// Credits keep two decimals when small, whole numbers otherwise (same as the web app).
export const formatCredits = (n: number) =>
	n.toLocaleString(undefined, { maximumFractionDigits: n < 10 ? 2 : 0 });

function balanceLine(account: SegraAccount): { text: string; low: boolean } {
	if (account.status === "setting_up")
		return { low: false, text: "Setting up your account…" };
	if (account.status === "empty") return { low: true, text: "Balance used up" };
	return { low: false, text: `${formatCredits(account.credits)} credits left` };
}

export type SegraAccountState = {
	account: SegraAccount | null;
	proUrl: string | null;
	/** Null until the first answer; true with a null account means Segra couldn't be reached. */
	signedIn: boolean | null;
	/** Reloads now; resolves once the answer is in. */
	refresh: () => Promise<void>;
};

/** The signed-in Segra account, kept fresh while the app is open. */
export function useSegraAccount(
	options: { running?: boolean } = {},
): SegraAccountState {
	const [sessionRunning, setSessionRunning] = useState(false);
	const fast = sessionRunning || Boolean(options.running);
	const [account, setAccount] = useState<SegraAccount | null>(null);
	const [proUrl, setProUrl] = useState<string | null>(null);
	const [signedIn, setSignedIn] = useState<boolean | null>(null);
	const loadRef = useRef<() => Promise<void>>(async () => undefined);

	useEffect(() => {
		let cancelled = false;
		const load = () =>
			// No visibility check: WebKitGTK can report a shown window as hidden.
			desktopClient
				.invoke<{
					account: SegraAccount | null;
					proUrl?: string;
					signedIn?: boolean;
				}>("segra_account")
				.then((result) => {
					if (cancelled) return;
					// Anything without a credit balance isn't shown.
					const next = result?.account;
					setAccount(typeof next?.credits === "number" ? next : null);
					setProUrl(result?.proUrl ?? null);
					setSignedIn(result?.signedIn ?? Boolean(next));
				})
				.catch(() => undefined);
		loadRef.current = load;
		window.addEventListener("focus", load);
		const unsubscribers = [
			// Loads once the sidecar connection is up (and again after a reconnect).
			desktopClient.subscribeTransportState((state) => {
				if (state === "connected") load();
			}),
			// Sign-in and sign-out change the provider catalog.
			subscribeToProviderCatalogInvalidation(load),
			// A turn finished: usage is reported just after the response ends.
			desktopClient.subscribe("chat_session_status", (payload) => {
				const status = (payload as { status?: unknown } | null)?.status;
				setSessionRunning(status === "running" || status === "starting");
				if (status !== "running" && status !== "starting") {
					window.setTimeout(load, AFTER_TURN_MS);
				}
			}),
		];
		return () => {
			cancelled = true;
			window.removeEventListener("focus", load);
			for (const unsubscribe of unsubscribers) unsubscribe();
		};
	}, []);

	useEffect(() => {
		const timer = window.setInterval(
			() => void loadRef.current(),
			fast ? RUNNING_REFRESH_MS : REFRESH_MS,
		);
		return () => window.clearInterval(timer);
	}, [fast]);

	const refresh = useCallback(() => loadRef.current(), []);
	return { account, proUrl, signedIn, refresh };
}

/**
 * Shown in a running chat while the server moves credits to the model in use
 * (the Segra provider is waiting and will resend the request by itself).
 */
export function WorkingExtraHardBanner({
	wrap = (node) => node,
}: {
	/** Wraps the banner only when it shows (e.g. in a scroller row). */
	wrap?: (banner: ReactNode) => ReactNode;
}) {
	const { account } = useSegraAccount({ running: true });
	if (!account?.rebalancing) return null;
	return wrap(
		<div
			className="flex items-center gap-2 rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-sm font-medium text-primary"
			role="status"
		>
			<RotateCw className="size-4 animate-spin" />
			Working extra hard…
		</div>,
	);
}

/** Reloads the balance, spinning until the answer is in. */
export function RefreshBalanceButton({
	className,
	onRefresh,
}: {
	className?: string;
	onRefresh: () => Promise<void>;
}) {
	const [refreshing, setRefreshing] = useState(false);
	return (
		<button
			aria-label="Refresh credits"
			className={cn(
				"inline-flex shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
				className,
			)}
			disabled={refreshing}
			onClick={() => {
				setRefreshing(true);
				void onRefresh().finally(() => setRefreshing(false));
			}}
			title="Refresh credits"
			type="button"
		>
			<RotateCw className={cn("size-3.5", refreshing && "animate-spin")} />
		</button>
	);
}

/**
 * The signed-in Segra account's balance; renders nothing when signed out.
 * Clicking it opens Settings → Account.
 */
export function SegraBalance({ className }: { className?: string }) {
	const { account, proUrl, refresh } = useSegraAccount();

	if (!account) return null;
	const { text, low } = balanceLine(account);
	// Free accounts can ask for credits to try Pro (more so once theirs run out).
	const action = proUrl && account.tier === "free" ? "Try Pro" : null;
	return (
		<span
			className={cn(
				"flex min-w-0 items-center gap-2 text-xs tabular-nums",
				className,
			)}
		>
			<button
				className={cn(
					"truncate rounded-sm hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
					low ? "text-destructive" : "text-muted-foreground",
				)}
				onClick={() => openSettingsSection("Account")}
				title={`Signed in to Segra as ${account.userId}. ${PRICING_NOTE}`}
				type="button"
			>
				{text}
			</button>
			<RefreshBalanceButton className="size-5" onRefresh={refresh} />
			{action && proUrl ? (
				<button
					className="shrink-0 font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
					onClick={() => void openExternalUrl(proUrl)}
					type="button"
				>
					{action}
				</button>
			) : null}
		</span>
	);
}

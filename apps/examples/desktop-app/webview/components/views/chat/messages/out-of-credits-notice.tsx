"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { useSegraAccount } from "@/components/segra-balance";
import { openExternalUrl } from "@/lib/desktop-client";

const AUTO_RETRY_MS = 60_000;
// A retry that fails the same way mounts a new notice: don't loop every minute.
const AUTO_RETRY_COOLDOWN_MS = 5 * 60_000;
let lastAutoRetryAt = 0;

/** Friendly "out of credits" notice; the wording depends on the live account. */
export function OutOfCreditsNotice({
	onAutoRetry,
}: {
	onAutoRetry?: () => Promise<void>;
}) {
	const { account, proUrl } = useSegraAccount();
	const empty = account
		? !account.rebalancing &&
			(account.credits <= 0 || account.status === "empty")
		: true;
	// Credits exist: the provider account is still being funded, so retry once.
	const preparing = !empty;
	const retryRef = useRef(onAutoRetry);
	retryRef.current = onAutoRetry;
	const canAutoRetry =
		preparing &&
		Boolean(onAutoRetry) &&
		Date.now() - lastAutoRetryAt >= AUTO_RETRY_COOLDOWN_MS;
	useEffect(() => {
		if (!canAutoRetry) return;
		const timer = window.setTimeout(() => {
			lastAutoRetryAt = Date.now();
			void retryRef.current?.();
		}, AUTO_RETRY_MS);
		return () => window.clearTimeout(timer);
	}, [canAutoRetry]);

	const paid = account?.tier === "paid";
	const button = proUrl ? (
		<div>
			<Button
				onClick={() => void openExternalUrl(proUrl)}
				size="sm"
				type="button"
				variant="outline"
			>
				{paid ? "Top up credits" : "Get credits"}
			</Button>
		</div>
	) : null;
	if (preparing) {
		// Credits held at other models' accounts never move here, so offer a way out.
		return (
			<div className="flex flex-col gap-2">
				<p>
					<strong>Getting your credits ready for this model.</strong>
				</p>
				<p>
					This usually takes about a minute. Press Retry shortly.
					{canAutoRetry ? " Retrying in a minute…" : ""} If this keeps
					happening, top up your credits or switch to another model.
				</p>
				{button}
			</div>
		);
	}
	const ask = !account
		? "Top up your credits"
		: paid
			? "Top up your credits or contact support"
			: "Ask for more credits";
	return (
		<div className="flex flex-col gap-2">
			<p>
				<strong>You're out of credits.</strong>
			</p>
			<p>Your work so far is saved. {ask}, then press Retry.</p>
			{button}
		</div>
	);
}

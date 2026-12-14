"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatCredits } from "@/components/segra-balance";
import { SegraFeedbackDialog } from "@/components/segra-feedback-dialog";
import { Button } from "@/components/ui/button";
import { desktopClient } from "@/lib/desktop-client";
import { segraModelLabel } from "@/lib/segra-models";

// `{segra}/move`, as relayed by the sidecar's `segra_move` command.
type Move = {
	state: "ready" | "preparing" | "movable" | "moving" | "top_up";
	from?: Array<{ model: string; name: string; credits: number }>;
};

const POLL_MS = 10_000;
const MAX_WAIT_MS = 70_000;

/**
 * Shown when the selected model has no money: offers to move credits from other
 * models (only on a click), or says how to get a top-up.
 */
export function OutOfCreditsNotice({
	model,
	onRetry,
}: {
	model: string;
	onRetry?: () => Promise<void>;
}) {
	// null until the first answer; "slow" once waiting passed MAX_WAIT_MS.
	const [view, setView] = useState<Move | "slow" | null>(null);
	const [feedbackOpen, setFeedbackOpen] = useState(false);
	const retryRef = useRef(onRetry);
	retryRef.current = onRetry;
	const mounted = useRef(true);
	const timer = useRef<number>(undefined);

	// `retry`: the user asked for a move, so rerun once when it arrives.
	const ask = useCallback(
		async (action: "check" | "move", retry: boolean, deadline: number) => {
			const answer = await desktopClient
				.invoke<{ move: Move | null }>("segra_move", { action, model })
				.then((result) => result?.move)
				.catch(() => null);
			// After the click, a slow or busy server may still be moving: keep asking.
			const move: Move | null | undefined =
				answer ?? (retry ? { state: "moving" } : null);
			if (!mounted.current) return;
			const state = move?.state;
			if (state === "preparing" || state === "moving") {
				if (Date.now() >= deadline) return setView("slow");
				timer.current = window.setTimeout(
					() => void ask("check", retry, deadline),
					POLL_MS,
				);
			}
			setView(move ?? { state: "top_up" });
			if (state === "ready" && retry) void retryRef.current?.();
		},
		[model],
	);

	useEffect(() => {
		mounted.current = true;
		void ask("check", false, Date.now() + MAX_WAIT_MS);
		return () => {
			mounted.current = false;
			window.clearTimeout(timer.current);
		};
	}, [ask]);

	const label = segraModelLabel(model) ?? "this model";
	let text: string;
	let buttons: Array<[string, () => void]> = [];
	if (view === null) {
		text = "Checking your credits...";
	} else if (view === "slow") {
		text = "Still moving your credits. Press Retry in a few minutes.";
	} else if (view.state === "preparing" || view.state === "moving") {
		text = "Getting your credits ready...";
	} else if (view.state === "ready") {
		text = `Your credits for ${label} are ready.`;
		if (onRetry) buttons = [["Retry", () => void onRetry()]];
	} else if (view.state === "movable") {
		const from = view.from ?? [];
		const total = from.reduce((sum, source) => sum + source.credits, 0);
		text = `${formatCredits(total)} credits are on ${from.map((source) => source.name).join(" and ")}. Bring them to ${label}?`;
		buttons = [
			[
				"Move credits",
				() => {
					setView({ state: "moving" });
					void ask("move", true, Date.now() + MAX_WAIT_MS);
				},
			],
			["No thanks", () => setView({ state: "top_up" })],
		];
	} else {
		text =
			"You need a top-up. Open Send feedback in the left sidebar, tell us what you like and don't like, and we'll send you some credits.";
		buttons = [["Send feedback", () => setFeedbackOpen(true)]];
	}

	return (
		<div className="flex flex-col gap-2">
			<output>{text}</output>
			{buttons.length > 0 ? (
				<div className="flex gap-2">
					{buttons.map(([name, onClick]) => (
						<Button
							key={name}
							onClick={onClick}
							size="sm"
							type="button"
							variant="outline"
						>
							{name}
						</Button>
					))}
				</div>
			) : null}
			<SegraFeedbackDialog onOpenChange={setFeedbackOpen} open={feedbackOpen} />
		</div>
	);
}

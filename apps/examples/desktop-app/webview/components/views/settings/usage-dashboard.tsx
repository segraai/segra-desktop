"use client";

import { Loader2, RotateCw } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { desktopClient } from "@/lib/desktop-client";
import { cn } from "@/lib/utils";
import {
	type CellKey,
	CREDIT_USD,
	cellOf,
	type Family,
	familiesIn,
	formatUsd,
	niceMax,
	totalOf,
} from "./usage-prices";
import {
	dailyAverage,
	deltaPercent,
	formatCompact,
	formatDay,
	isEmpty,
	type UsageDay,
	type UsageStats,
} from "./usage-stats";

export const LOCAL_ONLY_NOTE =
	"Based on chats stored on this computer. Credit spending history isn't available yet. Dollars are today's Segra rates converted at the 0G price, not a ledger of credits actually charged.";

type ChartMetric = "usd" | "tokens" | "replies";

const METRICS: Array<{ id: ChartMetric; label: string; key: CellKey }> = [
	{ id: "usd", label: "Dollars", key: "usd" },
	{ id: "tokens", label: "Tokens", key: "t" },
	{ id: "replies", label: "Replies", key: "r" },
];

const PERIOD = 30;

function Delta({ current, previous }: { current: number; previous: number }) {
	const pct = deltaPercent(current, previous);
	return (
		<span className="min-h-4 text-xs tabular-nums text-muted-foreground">
			{pct === null
				? "\u00a0"
				: `${pct > 0 ? "▲" : pct < 0 ? "▼" : "•"} ${Math.abs(pct)}% vs previous 30 days`}
		</span>
	);
}

function Stat({
	label,
	value,
	note,
}: {
	label: string;
	value: string;
	note: ReactNode;
}) {
	return (
		<div className="flex min-w-0 flex-col gap-0.5 p-3">
			<dt className="text-xs text-muted-foreground">{label}</dt>
			<dd className="truncate text-xl font-semibold tabular-nums text-foreground">
				{value}
			</dd>
			{note}
		</div>
	);
}

/** The four headline tiles for the last 30 days compared with the 30 before. */
export function StatTiles({ stats }: { stats: UsageStats }) {
	const days = stats.days.slice(-PERIOD);
	const prev = stats.days.slice(0, -PERIOD);
	const c = {
		u: totalOf(days, "usd"),
		t: totalOf(days, "t"),
		r: totalOf(days, "r"),
	};
	const p = {
		u: totalOf(prev, "usd"),
		t: totalOf(prev, "t"),
		r: totalOf(prev, "r"),
	};
	return (
		<dl
			aria-label="Usage, last 30 days"
			className="grid grid-cols-2 divide-x divide-y overflow-hidden rounded-xl border bg-card sm:grid-cols-4 sm:divide-y-0 [&>*:nth-child(odd)]:border-l-0 sm:[&>*:nth-child(odd)]:border-l"
		>
			<Stat
				label="Est. spend"
				note={<Delta current={c.u} previous={p.u} />}
				value={`~${formatUsd(c.u)}`}
			/>
			<Stat
				label="Tokens"
				note={<Delta current={c.t} previous={p.t} />}
				value={formatCompact(c.t)}
			/>
			<Stat
				label="Replies"
				note={<Delta current={c.r} previous={p.r} />}
				value={c.r.toLocaleString()}
			/>
			<Stat
				label="Avg per day"
				note={
					<span className="text-xs tabular-nums text-muted-foreground">
						{formatCompact(dailyAverage(c.t, PERIOD))} tokens
					</span>
				}
				value={`~${formatUsd(dailyAverage(c.u, PERIOD))}`}
			/>
		</dl>
	);
}

const W = 640;
const H = 220;
const PAD = { left: 44, right: 6, top: 8, bottom: 22 };

function formatValue(v: number, metric: ChartMetric): string {
	if (metric === "usd") return formatUsd(v);
	return metric === "tokens" ? formatCompact(v) : v.toLocaleString();
}

function axisLabel(v: number, metric: ChartMetric): string {
	if (metric === "usd")
		return `$${v >= 10 ? Math.round(v) : Math.round(v * 100) / 100}`;
	return formatCompact(v);
}

function StackedChart({
	days,
	families,
	metric,
}: {
	days: UsageDay[];
	families: Family[];
	metric: ChartMetric;
}) {
	const [active, setActive] = useState<number | null>(null);
	const key = METRICS.find((m) => m.id === metric)?.key ?? "usd";
	const val = (d: UsageDay, f: Family) => cellOf(d.byModel?.[f.id], f)[key];
	const totals = days.map((d) => families.reduce((s, f) => s + val(d, f), 0));
	const max = niceMax(Math.max(0, ...totals));
	const plotW = W - PAD.left - PAD.right;
	const plotH = H - PAD.top - PAD.bottom;
	const slot = plotW / days.length;
	const barW = slot * 0.72;
	const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
	const last = days.length - 1;
	const shown = active === null ? null : days[active];
	const unitLabel = METRICS.find((m) => m.id === metric)?.label.toLowerCase();

	const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
		const r = e.currentTarget.getBoundingClientRect();
		const k = Math.floor(
			(((e.clientX - r.left) / r.width) * W - PAD.left) / slot,
		);
		setActive(k >= 0 && k < days.length ? k : null);
	};
	const onKey = (e: React.KeyboardEvent<SVGSVGElement>) => {
		if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
		e.preventDefault();
		const step = e.key === "ArrowRight" ? 1 : -1;
		setActive(Math.min(last, Math.max(0, (active ?? last) + step)));
	};

	return (
		<div>
			<p
				aria-live="polite"
				className="mt-2 min-h-5 text-xs tabular-nums text-muted-foreground"
			>
				{shown ? (
					<>
						<b className="font-semibold text-foreground">
							{formatDay(shown.date)}
						</b>
						{" · "}
						{families
							.map((f) => ({ f, v: val(shown, f) }))
							.filter((x) => x.v > 0)
							.map((x) => (
								<span className="mr-3" key={x.f.id}>
									<span style={{ color: x.f.color }}>■</span> {x.f.name}{" "}
									{formatValue(x.v, metric)}
								</span>
							))}
						{totals[active as number] > 0
							? `· total ${formatValue(totals[active as number], metric)}`
							: "none"}
					</>
				) : (
					"Hover, or focus the chart and use ← → to step through days"
				)}
			</p>
			<svg
				aria-label={`Stacked daily ${unitLabel} by model, last 30 days`}
				className="mt-2 h-auto w-full rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
				onBlur={() => setActive(null)}
				onKeyDown={onKey}
				onMouseLeave={() => setActive(null)}
				onMouseMove={onMove}
				role="img"
				// biome-ignore lint/a11y/noNoninteractiveTabindex: one tab stop; arrows step through days
				tabIndex={0}
				viewBox={`0 0 ${W} ${H}`}
			>
				{[1, 2, 3].map((g) => {
					const v = (max * g) / 3;
					return (
						<g key={g}>
							<line
								className="stroke-border"
								x1={PAD.left}
								x2={W - PAD.right}
								y1={y(v)}
								y2={y(v)}
							/>
							<text
								className="fill-muted-foreground text-[10px]"
								textAnchor="end"
								x={PAD.left - 6}
								y={y(v) + 3}
							>
								{axisLabel(v, metric)}
							</text>
						</g>
					);
				})}
				<line
					className="stroke-border"
					x1={PAD.left}
					x2={W - PAD.right}
					y1={y(0)}
					y2={y(0)}
				/>
				{days.map((d, k) => {
					const x = PAD.left + k * slot + (slot - barW) / 2;
					let acc = 0;
					const bars = families.map((f) => {
						const v = val(d, f);
						if (v <= 0) return null;
						const h = Math.max((v / max) * plotH, 1);
						const bar = (
							<rect
								fill={f.color}
								height={h}
								key={f.id}
								opacity={active === null || active === k ? 1 : 0.55}
								rx={1}
								width={barW}
								x={x}
								y={y(acc) - h}
							/>
						);
						acc += v;
						return bar;
					});
					return (
						<g key={d.date}>
							{bars}
							{acc === 0 ? (
								<rect
									className="fill-border"
									height={1.5}
									width={barW}
									x={x}
									y={y(0) - 1.5}
								/>
							) : null}
							{(last - k) % 7 === 0 ? (
								<text
									className="fill-muted-foreground text-[10px]"
									textAnchor="middle"
									x={PAD.left + k * slot + slot / 2}
									y={H - 6}
								>
									{k === last ? "Today" : formatDay(d.date)}
								</text>
							) : null}
						</g>
					);
				})}
				{active !== null ? (
					<rect
						className="stroke-foreground/25"
						fill="none"
						height={plotH}
						width={slot}
						x={PAD.left + active * slot}
						y={PAD.top}
					/>
				) : null}
			</svg>
		</div>
	);
}

function ModelTable({
	days,
	families,
}: {
	days: UsageDay[];
	families: Family[];
}) {
	const rows = families
		.map((f) => {
			const t = { r: 0, t: 0, usd: 0 };
			for (const d of days) {
				const c = cellOf(d.byModel?.[f.id], f);
				t.r += c.r;
				t.t += c.t;
				t.usd += c.usd;
			}
			return { f, ...t };
		})
		.filter((x) => x.r > 0)
		.sort((a, b) => b.usd - a.usd || b.t - a.t);
	const totalUsd = rows.reduce((s, x) => s + x.usd, 0) || 1;
	const th = "px-2.5 py-2 text-right text-xs font-medium text-muted-foreground";
	const td = "whitespace-nowrap px-2.5 py-2 text-right tabular-nums";
	return (
		<section aria-label="By model">
			<h3 className="text-sm font-medium text-foreground">By model</h3>
			<div className="mt-1 overflow-x-auto">
				<table className="w-full border-collapse text-sm">
					<thead>
						<tr className="border-b">
							<th className={cn(th, "text-left")}>Model</th>
							<th className={th}>Replies</th>
							<th className={th}>Tokens</th>
							<th className={th}>Est. cost</th>
							<th className={th}>Credits</th>
							<th className={th}>Share</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((x) => (
							<tr className="border-b last:border-0" key={x.f.id}>
								<td className={cn(td, "text-left")}>
									<span className="inline-flex items-center gap-2">
										<i
											className="inline-block size-2.5 rounded-sm"
											style={{ background: x.f.color }}
										/>
										{x.f.name}
									</span>
								</td>
								<td className={td}>{x.r.toLocaleString()}</td>
								<td className={td}>{formatCompact(x.t)}</td>
								<td className={td}>
									{x.f.p.i + x.f.p.o > 0 ? `~${formatUsd(x.usd)}` : "—"}
								</td>
								<td className={td}>
									{x.f.credits ? formatCompact(x.usd / CREDIT_USD) : "—"}
								</td>
								<td className={cn(td, "min-w-24")}>
									<div
										className="h-1.5 rounded-full bg-muted"
										title={`${Math.round((x.usd / totalUsd) * 100)}%`}
									>
										<div
											className="h-full rounded-full"
											style={{
												background: x.f.color,
												width: `${(x.usd / totalUsd) * 100}%`,
											}}
										/>
									</div>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</section>
	);
}

function Share({
	title,
	rows,
	total,
}: {
	title: string;
	rows: Array<{ name: string; tokens: number }>;
	/** All tokens in the period, so shares stay honest when only the top 5 rows show. */
	total: number;
}) {
	const top = rows.slice(0, 5);
	return (
		<section aria-label={title}>
			<h3 className="text-sm font-medium text-foreground">{title}</h3>
			{top.length === 0 ? (
				<p className="mt-2 text-xs text-muted-foreground">No data yet</p>
			) : (
				<ul className="mt-2 flex flex-col gap-2">
					{top.map((r) => {
						const pct = total > 0 ? Math.round((r.tokens / total) * 100) : 0;
						return (
							<li key={r.name}>
								<div className="flex justify-between gap-2 text-xs">
									<span className="truncate text-foreground" title={r.name}>
										{r.name}
									</span>
									<span className="shrink-0 tabular-nums text-muted-foreground">
										{formatCompact(r.tokens)} · {pct}%
									</span>
								</div>
								<div className="mt-1 h-1.5 rounded-full bg-muted">
									<div
										className="h-full rounded-full bg-primary"
										style={{ width: `${pct}%` }}
									/>
								</div>
							</li>
						);
					})}
				</ul>
			)}
		</section>
	);
}

export type UsageState = {
	stats: UsageStats | null;
	failed: boolean;
	loading: boolean;
	load: (fresh?: boolean) => Promise<void>;
};

/** Loads usage once; `enabled=false` skips the load when a parent owns it. */
export function useUsageStats(enabled = true): UsageState {
	const [stats, setStats] = useState<UsageStats | null>(null);
	const [failed, setFailed] = useState(false);
	const [loading, setLoading] = useState(enabled);

	// `fresh` skips the sidecar's 60-second cache (refresh and retry buttons).
	const load = useCallback(async (fresh = false) => {
		setLoading(true);
		try {
			const res = await desktopClient.invoke<UsageStats>(
				"usage_stats",
				fresh ? { fresh: true } : undefined,
			);
			if (!Array.isArray(res?.days) || res.days.length === 0)
				throw new Error("bad usage_stats");
			setStats(res);
			setFailed(false);
		} catch {
			setFailed(true);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (enabled) void load();
	}, [enabled, load]);

	return { stats, failed, loading, load };
}

/** Settings → Account usage dashboard, built from chats stored locally. */
export function UsageDashboard({ usage }: { usage?: UsageState }) {
	const own = useUsageStats(!usage);
	const { stats, failed, loading, load } = usage ?? own;
	const [metric, setMetric] = useState<ChartMetric>("usd");

	let body: ReactNode;
	if (failed && !stats) {
		body = (
			<div className="flex items-center justify-between gap-3 p-4">
				<p className="text-sm text-muted-foreground" role="alert">
					Couldn't load usage.
				</p>
				<Button
					className="h-8 px-3 text-sm"
					onClick={() => void load(true)}
					type="button"
					variant="outline"
				>
					<RotateCw className="size-4" />
					Try again
				</Button>
			</div>
		);
	} else if (!stats) {
		body = (
			<p className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
				<Loader2 className="size-4 animate-spin" />
				Loading usage…
			</p>
		);
	} else if (isEmpty(stats.days)) {
		body = (
			<p className="p-4 text-sm text-muted-foreground">
				No usage on this computer yet
			</p>
		);
	} else {
		const days = stats.days.slice(-PERIOD);
		const families = familiesIn(days);
		const totalTokens = totalOf(days, "t");
		body = (
			<div className="flex flex-col gap-5 p-4">
				<section aria-label="Daily usage">
					<div className="flex flex-wrap items-start justify-between gap-2">
						<div className="min-w-0 flex-1">
							<h3 className="text-sm font-medium text-foreground">
								Per day, by model
							</h3>
							<p className="mt-1 text-xs text-muted-foreground">
								{LOCAL_ONLY_NOTE}
							</p>
						</div>
						<fieldset
							aria-label="Chart metric"
							className="flex rounded-md border p-0.5"
						>
							{METRICS.map((m) => (
								<button
									aria-pressed={metric === m.id}
									className={cn(
										"rounded px-2 py-0.5 text-xs",
										metric === m.id
											? "bg-primary text-primary-foreground"
											: "text-muted-foreground hover:text-foreground",
									)}
									key={m.id}
									onClick={() => setMetric(m.id)}
									type="button"
								>
									{m.label}
								</button>
							))}
						</fieldset>
					</div>
					<ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
						{families.map((f) => (
							<li className="inline-flex items-center gap-1.5" key={f.id}>
								<i
									className="inline-block size-2.5 rounded-sm"
									style={{ background: f.color }}
								/>
								{f.name}
							</li>
						))}
					</ul>
					<StackedChart days={days} families={families} metric={metric} />
				</section>
				<ModelTable days={days} families={families} />
				<Share
					rows={stats.workspaces.map((w) => ({
						name: w.name,
						tokens: w.tokens,
					}))}
					title="Top workspaces"
					total={totalTokens}
				/>
			</div>
		);
	}

	return (
		<section aria-label="Usage">
			<div className="flex items-start justify-between gap-2">
				<div>
					<h2 className="text-lg font-semibold text-foreground">Usage</h2>
					<p className="text-sm text-muted-foreground">Last 30 days</p>
				</div>
				<Button
					aria-label="Refresh usage"
					className="size-7"
					disabled={loading}
					onClick={() => void load(true)}
					size="icon"
					type="button"
					variant="ghost"
				>
					<RotateCw className={cn("size-3.5", loading && "animate-spin")} />
				</Button>
			</div>
			<div className="mt-3 rounded-lg border">{body}</div>
		</section>
	);
}

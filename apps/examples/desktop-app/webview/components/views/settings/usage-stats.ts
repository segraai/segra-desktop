/** Replies, uncached input, cache-read and output tokens for one model family. */
export type ModelDay = { r: number; i: number; c: number; o: number };

export type UsageDay = {
	date: string;
	messages: number;
	inputTokens: number;
	outputTokens: number;
	cost: number;
	chats: number;
	byModel: Record<string, ModelDay>;
};

export type UsageBreakdown = { name: string; messages: number; tokens: number };

export type UsageStats = {
	generatedAt: number;
	days: UsageDay[];
	models: Array<{ model: string; messages: number; tokens: number }>;
	workspaces: UsageBreakdown[];
	chats30: number;
};

export type Metric = "tokens" | "messages";

export const dayTokens = (d: UsageDay) => d.inputTokens + d.outputTokens;

export function dayValue(d: UsageDay, metric: Metric): number {
	return metric === "tokens" ? dayTokens(d) : d.messages;
}

export type PeriodTotals = {
	messages: number;
	tokens: number;
	chats: number;
	cost: number;
};

/** Sums days into totals; `chats` is the sum of per-day active chats. */
export function sumPeriod(days: UsageDay[]): PeriodTotals {
	const t = { messages: 0, tokens: 0, chats: 0, cost: 0 };
	for (const d of days) {
		t.messages += d.messages;
		t.tokens += dayTokens(d);
		t.chats += d.chats;
		t.cost += d.cost;
	}
	return t;
}

/** Percent change vs previous; null when previous is 0 (nothing to compare). */
export function deltaPercent(current: number, previous: number): number | null {
	if (!(previous > 0)) return null;
	return Math.round(((current - previous) / previous) * 100);
}

export function busiestDay(days: UsageDay[], metric: Metric): UsageDay | null {
	let best: UsageDay | null = null;
	for (const d of days) {
		if (
			dayValue(d, metric) > 0 &&
			(!best || dayValue(d, metric) > dayValue(best, metric))
		)
			best = d;
	}
	return best;
}

export function dailyAverage(total: number, dayCount: number): number {
	return dayCount > 0 ? total / dayCount : 0;
}

export function isEmpty(days: UsageDay[]): boolean {
	return days.every(
		(d) => d.messages === 0 && dayTokens(d) === 0 && d.chats === 0,
	);
}

export function formatCompact(n: number): string {
	const abs = Math.abs(n);
	const fmt = (v: number, unit: string) =>
		`${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10}${unit}`;
	if (abs >= 1e9) return fmt(n / 1e9, "B");
	if (abs >= 1e6) return fmt(n / 1e6, "M");
	if (abs >= 1e3) return fmt(n / 1e3, "k");
	return String(Math.round(n));
}

const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];

/** "2025-11-05" -> "Nov 5". */
export function formatDay(date: string): string {
	const [, m, d] = date.split("-").map(Number);
	return `${MONTHS[(m ?? 1) - 1] ?? ""} ${d ?? ""}`;
}

import type { ModelDay, UsageDay } from "./usage-stats";

// segra-web CREDITS_PER_0G = 100. The 0G spot price is a snapshot, so past days
// are valued at today's rates.
export const ZG_USD = 0.095514;
export const CREDIT_USD = ZG_USD / 100;

// Segra lists only a sent/received price, so cached tokens are charged at the input rate.
const cr = (i: number, o: number) => ({
	i: i * CREDIT_USD,
	c: i * CREDIT_USD,
	o: o * CREDIT_USD,
});

export type Family = {
	id: string;
	name: string;
	/** CSS colour; custom properties are defined in globals.css for light and dark. */
	color: string;
	/** USD per million tokens. */
	p: { i: number; c: number; o: number };
	/** Segra credits per million tokens [in, out]; absent for non-Segra models. */
	credits?: [number, number];
	basis: string;
};

export const FAMILIES: Family[] = [
	{
		id: "glm-flash",
		name: "GLM-5.3 Flash",
		color: "var(--series-glm-flash)",
		p: cr(154, 515),
		credits: [154, 515],
		basis: "Segra: 154 in / 515 out credits per M",
	},
	{
		id: "glm",
		name: "GLM-5.3",
		color: "var(--series-glm)",
		p: cr(1462, 4595),
		credits: [1462, 4595],
		basis: "Segra: 1,462 in / 4,595 out credits per M",
	},
	{
		id: "deepseek",
		name: "DeepSeek V4.1 Flash",
		color: "var(--series-deepseek)",
		p: { i: 0.3, c: 0.006, o: 1.2 },
		basis: "List price (not a Segra model)",
	},
	{
		id: "0gm",
		name: "0GM 1.0",
		color: "var(--series-0gm)",
		p: cr(83, 495),
		credits: [83, 495],
		basis: "Segra: 83 in / 495 out credits per M",
	},
];

/** Neutral series for families without a price; shown in tokens and replies only. */
export const UNKNOWN_COLOR = "var(--series-unknown)";

export function familyFor(id: string): Family {
	return (
		FAMILIES.find((f) => f.id === id) ?? {
			id,
			name: id,
			color: UNKNOWN_COLOR,
			p: { i: 0, c: 0, o: 0 },
			basis: "No price known",
		}
	);
}

export type CellKey = "r" | "t" | "usd";

export function cellOf(e: ModelDay | undefined, f: Family) {
	if (!e) return { r: 0, t: 0, usd: 0 };
	return {
		r: e.r,
		t: e.i + e.c + e.o,
		usd: (e.i * f.p.i + e.c * f.p.c + e.o * f.p.o) / 1e6,
	};
}

/** Family ids present in the days, known families first (prototype order). */
export function familiesIn(days: UsageDay[]): Family[] {
	const ids = new Set<string>();
	for (const d of days)
		for (const id of Object.keys(d.byModel ?? {})) ids.add(id);
	const known = FAMILIES.filter((f) => ids.has(f.id));
	const rest = [...ids]
		.filter((id) => !FAMILIES.some((f) => f.id === id))
		.sort()
		.map(familyFor);
	return [...known, ...rest];
}

export function totalOf(days: UsageDay[], key: CellKey): number {
	let sum = 0;
	for (const d of days)
		for (const [id, e] of Object.entries(d.byModel ?? {}))
			sum += cellOf(e, familyFor(id))[key];
	return sum;
}

/** Rounds a chart maximum up to 1, 2, 5 or 10 times a power of ten. */
export function niceMax(v: number): number {
	if (!(v > 0)) return 1;
	const mag = 10 ** Math.floor(Math.log10(v));
	for (const m of [1, 2, 5, 10]) if (v <= m * mag) return m * mag;
	return 10 * mag;
}

export function formatUsd(n: number): string {
	if (n > 0 && n < 0.005) return "<$0.01";
	return `$${n.toFixed(n >= 100 ? 0 : 2)}`;
}

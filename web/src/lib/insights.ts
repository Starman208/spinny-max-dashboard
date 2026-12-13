// Rule-generated insights. Nothing here names a specific model, city or pattern: each rule scans
// the filtered data and reports whatever cell stands out, with its sample size.
import type { Row } from "./types";
import { groupBy, median } from "./stats";
import { fmtDays, fmtINR, fmtKmShort } from "./format";

export interface Insight { title: string; body: string; tone: "good" | "warn" | "info"; n: number }

const MIN_N = 8;

export function kmBand5(km: number): string {
  if (km < 15_000) return "<15k km";
  if (km < 30_000) return "15–30k km";
  if (km < 60_000) return "30–60k km";
  if (km < 100_000) return "60k–1 lakh km";
  return ">1 lakh km";
}

export const ageBand = (a: number) => (a <= 2 ? "0–2 yrs" : a <= 4 ? "3–4 yrs" : a <= 6 ? "5–6 yrs" : a <= 8 ? "7–8 yrs" : "9+ yrs");

/** Fastest-selling model × km band (sold cars, n ≥ MIN_N). */
export function fastestCell(sold: Row[], advice = true): Insight | null {
  const all = median(sold.map((r) => r.days!));
  let best: { k: string; med: number; n: number } | null = null;
  // model × km band first; fall back to segment × km band when the selection is small
  const keys: ((r: Row) => string)[] = [(r) => `${r.model} · ${kmBand5(r.km)}`, (r) => `${cap(r.segment.replace("_", " "))} · ${kmBand5(r.km)}`];
  for (const key of keys) {
    for (const [k, rs] of groupBy(sold, key)) {
      if (rs.length < MIN_N) continue;
      const m = median(rs.map((r) => r.days!))!;
      if (!best || m < best.med) best = { k, med: m, n: rs.length };
    }
    if (best) break;
  }
  if (!best || all == null) return null;
  return {
    title: "Fastest-selling sweet spot",
    body: `${best.k}: median ${fmtDays(best.med)} vs ${fmtDays(all)} overall (${best.n} cars).${advice ? " Buy more of these." : ""}`,
    tone: "good", n: best.n,
  };
}

/**
 * Biggest local mismatch: a car type (segment / fuel + age band / brand) that sells much slower in one city
 * than the same type in the other cities.
 */
export function localMismatch(sold: Row[], advice = true): Insight | null {
  const groupings: [string, (r: Row) => string][] = [
    ["segment", (r) => r.segment.replace("_", " ")],
    ["fuel·age", (r) => `${r.fuel.toLowerCase()} cars aged ${ageBand(r.age)}`],
    ["brand", (r) => r.brand],
  ];
  let best: { label: string; city: string; here: number; else_: number; n: number; ratio: number } | null = null;
  for (const [, key] of groupings) {
    for (const [k, rs] of groupBy(sold, key)) {
      const byCity = groupBy(rs, (r) => r.city);
      for (const [city, here] of byCity) {
        const others = rs.filter((r) => r.city !== city);
        if (here.length < MIN_N || others.length < MIN_N) continue;
        const h = median(here.map((r) => r.days!))!;
        const o = median(others.map((r) => r.days!))!;
        const ratio = h / o;
        if (!best || ratio > best.ratio) best = { label: k, city, here: h, else_: o, n: here.length, ratio };
      }
    }
  }
  if (!best || best.ratio < 1.25) return null;
  return {
    title: "Biggest local mismatch",
    body: `${cap(best.label)} take ${fmtDays(best.here)} to sell in ${best.city} vs ${fmtDays(best.else_)} in other cities ` +
      `(${best.ratio.toFixed(1)}× slower, ${best.n} cars).${advice ? " Buy fewer here, or move them (Hubs tab)." : ""}`,
    tone: "warn", n: best.n,
  };
}

export function ageingCapital(live: Row[], threshold = 45): Insight | null {
  const old = live.filter((r) => r.ageOnSite > threshold);
  if (!live.length) return null;
  const capital = old.reduce((s, r) => s + (r.purchase ?? 0) + (r.refurb ?? 0), 0);
  const worst = [...old].sort((a, b) => b.ageOnSite - a.ageOnSite)[0];
  return {
    title: "Ageing stock",
    body: old.length
      ? `${old.length} of ${live.length} live cars have been listed over ${threshold} days, tying up ${fmtINR(capital)}. ` +
        `Oldest: ${worst.year} ${worst.model} (${fmtKmShort(worst.km)} km) at ${worst.hub.split(",")[0].replace(" (simulated)", "")}, ${worst.ageOnSite} days.`
      : `No live car has been listed for more than ${threshold} days.`,
    tone: old.length ? "warn" : "good", n: old.length,
  };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

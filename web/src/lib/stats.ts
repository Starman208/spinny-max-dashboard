import type { Row } from "./types";

export function quantile(xs: number[], q: number): number | null {
  const v = xs.filter((x) => x != null && isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const pos = (v.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return v[lo] + (v[hi] - v[lo]) * (pos - lo);
}
export const median = (xs: number[]) => quantile(xs, 0.5);
export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function groupBy<T, K extends string | number>(xs: T[], key: (x: T) => K): Map<K, T[]> {
  const m = new Map<K, T[]>();
  for (const x of xs) {
    const k = key(x);
    const arr = m.get(k);
    if (arr) arr.push(x);
    else m.set(k, [x]);
  }
  return m;
}

/**
 * Kaplan–Meier "share still unsold" curve, evaluated at day 0..horizon.
 * Sold rows are events at `days`; live rows are censored at their days on site.
 */
export function kaplanMeier(rows: Row[], horizon = 120): { survival: number[]; median: number | null; n: number } {
  const obs = rows.map((r) => ({ t: Math.max(r.sold ? (r.days ?? 0) : r.ageOnSite, 0.5), e: r.sold }));
  obs.sort((a, b) => a.t - b.t);
  const out: number[] = new Array(horizon + 1).fill(1);
  let atRisk = obs.length;
  let s = 1;
  let i = 0;
  let med: number | null = null;
  const steps: [number, number][] = [];
  while (i < obs.length) {
    const t = obs[i].t;
    let d = 0;
    let c = 0;
    while (i < obs.length && obs[i].t === t) {
      if (obs[i].e) d++;
      else c++;
      i++;
    }
    if (d > 0 && atRisk > 0) {
      s *= 1 - d / atRisk;
      steps.push([t, s]);
      if (med == null && s <= 0.5) med = t;
    }
    atRisk -= d + c;
  }
  let j = 0;
  let cur = 1;
  for (let day = 0; day <= horizon; day++) {
    while (j < steps.length && steps[j][0] <= day) cur = steps[j++][1];
    out[day] = cur;
  }
  return { survival: out, median: med, n: obs.length };
}

export const ym = (d: string) => d.slice(0, 7);

export function monthsBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let y = +start.slice(0, 4);
  let m = +start.slice(5, 7);
  const ey = +end.slice(0, 4);
  const em = +end.slice(5, 7);
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

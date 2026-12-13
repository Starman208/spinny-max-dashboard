import type { Row } from "./types";
import { median } from "./stats";

export interface MatchedPair { car: Row; spinnyMedian: number; n: number; gap: number }

/**
 * Comparable-car matching (brief §8, tab 4): same model and city, model year ±1, km ±10,000.
 * gap = Spinny median listed price ÷ Cars24 listed price − 1, both at first listing.
 */
export function matchSpinny(cars24: Row[], spinny: Row[], yearTol = 1, kmTol = 10_000): MatchedPair[] {
  const idx = new Map<string, Row[]>();
  for (const s of spinny) {
    const k = `${s.model}|${s.city}`;
    const a = idx.get(k);
    if (a) a.push(s);
    else idx.set(k, [s]);
  }
  const out: MatchedPair[] = [];
  for (const c of cars24) {
    const cand = (idx.get(`${c.model}|${c.city}`) ?? []).filter(
      (s) => Math.abs(s.year - c.year) <= yearTol && Math.abs(s.km - c.km) <= kmTol,
    );
    if (!cand.length) continue;
    // adjust each Spinny price to the Cars24 car's year/km using the fair-price model ratio
    const adj = cand.map((s) => s.firstPrice * (c.fair / s.fair));
    const m = median(adj)!;
    out.push({ car: c, spinnyMedian: m, n: cand.length, gap: m / c.firstPrice - 1 });
  }
  return out;
}

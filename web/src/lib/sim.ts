// Procurement engine + Monte Carlo + survival helpers. Everything is computed from the exported models
// and empirical ratios measured on the data (models.json -> empirical), never from the planted answer key.
import type { Meta, Models, Row } from "./types";
import { fairPrice, logDaysMu, normCdf, type CarInput } from "./models";
import { median } from "./stats";

// ---------------------------------------------------------------- random numbers (seeded, repeatable)
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function gauss(r: () => number) {
  let u = 0;
  while (u === 0) u = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

/** Inverse standard normal CDF (Acklam). */
export function invNorm(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pl) return -invNorm(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Median remaining days for a car already unsold after t days (log-normal model with location mu). */
export function remainingMedian(mu: number, sigma: number, t: number): number {
  if (t <= 0) return Math.exp(mu);
  const S = 1 - normCdf((Math.log(t) - mu) / sigma);
  if (S < 1e-6) return Math.exp(mu) * 0.5; // far in the tail: the model has little to say; assume half a fresh listing
  return Math.max(1, Math.exp(mu + sigma * invNorm(1 - S / 2)) - t);
}

// ---------------------------------------------------------------- empirical business ratios
export interface Ratios {
  purchaseCommon: number; purchaseRare: number; realisation: number; prepDays: number;
  refurbByAge: (age: number) => number; residSd: number;
}
export function ratiosFrom(models: Models, rows: Row[], meta: Meta): Ratios {
  const e = models.empirical as Record<string, Record<string, Record<string, number>>>;
  const sold = rows.filter((r) => r.platform === "Cars24" && r.sold && r.salePrice);
  const prep = rows.filter((r) => r.platform === "Cars24" && r.stockIn).map((r) => (Date.parse(r.listed) - Date.parse(r.stockIn!)) / 86_400_000);
  const ref = e.refurb_to_fair_by_age as unknown as Record<string, { mean: number }>;
  void meta;
  return {
    purchaseCommon: e.purchase_to_fair_by_brand_group.common.mean,
    purchaseRare: e.purchase_to_fair_by_brand_group.rare.mean,
    realisation: median(sold.map((r) => r.salePrice! / r.fair)) ?? 0.97,
    prepDays: median(prep) ?? 10,
    refurbByAge: (a) => (a <= 2 ? ref["0-2"].mean : a <= 4 ? ref["3-4"].mean : a <= 6 ? ref["5-6"].mean : ref["7+"].mean),
    residSd: models.fair_price.metrics.resid_sd_log ?? 0.035,
  };
}

// ---------------------------------------------------------------- procurement
export type Risk = "conservative" | "balanced" | "aggressive";
export const RISK: Record<Risk, { label: string; maxPerProfile: number; maxModelShare: number; daysQuantile: number; minEvidence: number; monthsOfSales: number; maxBrandShare: number; note: string }> = {
  conservative: { label: "Conservative", maxPerProfile: 2, maxModelShare: 0.15, daysQuantile: 0.8, minEvidence: 5, monthsOfSales: 1, maxBrandShare: 0.3, note: "80% of cars must sell within the day limit; ≤15% of budget per model, ≤30% per brand; 5+ past sales of the model in the city; at most ~1 month of its past sales" },
  balanced: { label: "Balanced", maxPerProfile: 4, maxModelShare: 0.25, daysQuantile: 0.5, minEvidence: 2, monthsOfSales: 2, maxBrandShare: 0.4, note: "Typical (median) car must sell within the day limit; ≤25% of budget per model, ≤40% per brand; at most ~2 months of its past sales" },
  aggressive: { label: "Aggressive", maxPerProfile: 8, maxModelShare: 0.4, daysQuantile: 0.35, minEvidence: 0, monthsOfSales: 4, maxBrandShare: 0.6, note: "Allows slower profiles; ≤40% of budget per model, ≤60% per brand; up to ~4 months of past sales" },
};

export interface ProcInputs {
  budgetCr: number; city: string; hub: string; brands: string[]; segments: string[];
  km: [number, number]; age: [number, number]; targetGm: number; maxDays: number; risk: Risk;
  pctPerDay: number; fixedPerDay: number;
}

export interface Candidate {
  key: string; model: string; brand: string; segment: string; fuel: string; age: number; year: number; km: number;
  fair: number; purchase: number; refurb: number; sale: number; mu: number; medDays: number; meanDays: number;
  qDays: number; gross: number; grossPct: number; hold: number; net: number; netPct: number; perRupee: number; evidence: number;
}

export function candidates(inp: ProcInputs, meta: Meta, models: Models, rows: Row[], R: Ratios): Candidate[] {
  const year0 = +meta.snapshot_date.slice(0, 4);
  const sigma = models.days_to_sell.sigma;
  const rc = RISK[inp.risk];
  const zq = invNorm(rc.daysQuantile);
  const minYear = new Map<string, number>();
  const evidence = new Map<string, number>();
  for (const r of rows) {
    if (r.platform !== "Cars24") continue;
    minYear.set(r.model, Math.min(minYear.get(r.model) ?? 9999, r.year));
    if (r.sold && r.city === inp.city && r.end! >= meta.window_start) evidence.set(r.model, (evidence.get(r.model) ?? 0) + 1);
  }
  const out: Candidate[] = [];
  const kmPerYear = models.features.km_per_year_normal;
  for (const [model, info] of Object.entries(meta.models)) {
    if (inp.brands.length && !inp.brands.includes(info.brand)) continue;
    if (inp.segments.length && !inp.segments.includes(info.segment)) continue;
    const rare = meta.brands[info.brand]?.rare;
    for (let age = Math.max(1, inp.age[0]); age <= inp.age[1]; age++) {
      if (year0 - age < (minYear.get(model) ?? year0 - 12)) continue;
      const kmSet = new Set([0.6, 1, 1.5].map((f) => Math.max(5000, Math.round((kmPerYear * age * f) / 5000) * 5000)));
      for (const km of kmSet) {
        if (km < inp.km[0] || km > inp.km[1]) continue;
        for (const fuel of info.fuels) {
          const x: CarInput = { model, brand: info.brand, segment: info.segment, city: inp.city, fuel, age_years: age, km_driven: km,
            owners: 1, out_of_state: false, month: 1, sale_month: 1, price_index: 1 };
          const fair = fairPrice(models, x);
          const purchase = fair * (rare ? R.purchaseRare : R.purchaseCommon);
          const refurb = fair * R.refurbByAge(age);
          const sale = fair * R.realisation;
          const mu = logDaysMu(models, x);
          const meanDays = Math.exp(mu + (sigma * sigma) / 2);
          const qDays = Math.exp(mu + sigma * zq);
          const gross = sale - purchase - refurb;
          const hold = (meanDays + R.prepDays) * (purchase * inp.pctPerDay + inp.fixedPerDay);
          const net = gross - hold;
          const ev = evidence.get(model) ?? 0;
          const c: Candidate = {
            key: `${model}|${fuel}|${age}|${km}`, model, brand: info.brand, segment: info.segment, fuel, age, year: year0 - age, km,
            fair, purchase, refurb, sale, mu, medDays: Math.exp(mu), meanDays, qDays, gross, grossPct: gross / sale, hold, net,
            netPct: net / sale, perRupee: net / (purchase + refurb), evidence: ev,
          };
          if (c.grossPct < inp.targetGm) continue;
          if (c.qDays > inp.maxDays) continue;
          if (ev < rc.minEvidence) continue;
          if (c.net <= 0) continue;
          out.push(c);
        }
      }
    }
  }
  return out.sort((a, b) => b.perRupee - a.perRupee);
}

export interface Pick { c: Candidate; count: number }
/** Greedy: best net margin per rupee first, one car at a time, within budget and diversification limits. */
export function chooseMix(cands: Candidate[], inp: ProcInputs): Pick[] {
  const budget = inp.budgetCr * 1e7;
  const rc = RISK[inp.risk];
  let spent = 0;
  const picks = new Map<string, Pick>();
  const byModel = new Map<string, number>();
  const modelCount = new Map<string, number>();
  const byBrand = new Map<string, number>();
  let progress = true;
  while (progress) {
    progress = false;
    for (const c of cands) {
      const cost = c.purchase + c.refurb;
      const p = picks.get(c.key);
      if ((p?.count ?? 0) >= rc.maxPerProfile) continue;
      if (spent + cost > budget) continue;
      if ((byModel.get(c.model) ?? 0) + cost > budget * rc.maxModelShare) continue;
      if ((byBrand.get(c.brand) ?? 0) + cost > budget * rc.maxBrandShare) continue;
      // sourcing realism: you cannot buy far more of a model than the city's market supplies
      const cap = Math.max(1, Math.ceil((c.evidence / 12) * rc.monthsOfSales));
      if ((modelCount.get(c.model) ?? 0) >= cap) continue;
      if (p) p.count++;
      else picks.set(c.key, { c, count: 1 });
      spent += cost;
      byModel.set(c.model, (byModel.get(c.model) ?? 0) + cost);
      modelCount.set(c.model, (modelCount.get(c.model) ?? 0) + 1);
      byBrand.set(c.brand, (byBrand.get(c.brand) ?? 0) + cost);
      progress = true;
      break; // re-scan from the best candidate each time
    }
  }
  return Array.from(picks.values()).sort((a, b) => b.c.perRupee - a.c.perRupee);
}

/** Assumption: a 1-sigma bad market month means +25% days and -3% prices for every car at once. */
export const MARKET_SHOCK = { days: 0.25, price: 0.03 };

export interface MonteCarlo {
  runs: number; profits: number[]; p10: number; p50: number; p90: number; lossProb: number;
  capital: { day: number; p10: number; p50: number; p90: number }[]; medianDays: number;
}

/** Monte Carlo over days-to-sell (log-normal) and sale price (model error) for the whole buy list. */
export function monteCarlo(picks: Pick[], inp: ProcInputs, models: Models, R: Ratios, runs = 1000, horizon = 180): MonteCarlo {
  const sigma = models.days_to_sell.sigma;
  const r = rng(42);
  const cars = picks.flatMap((p) => Array.from({ length: p.count }, () => p.c));
  const buyDay = cars.map((_, i) => (cars.length > 1 ? Math.round((i / (cars.length - 1)) * 28) : 0)); // buying spread over 4 weeks
  const step = 5;
  const grid = Array.from({ length: horizon / step + 1 }, (_, i) => i * step);
  const capRuns: number[][] = grid.map(() => []);
  const profits: number[] = [];
  const allDays: number[] = [];
  for (let k = 0; k < runs; k++) {
    let profit = 0;
    const cap = new Array(grid.length).fill(0);
    // market-wide shock shared by every car in this run (demand slump / price softening): cars are not independent
    const g = gauss(r);
    const shockDays = Math.exp(MARKET_SHOCK.days * g);
    const shockPrice = Math.exp(-MARKET_SHOCK.price * g);
    cars.forEach((c, i) => {
      const days = Math.exp(c.mu + sigma * gauss(r)) * shockDays;
      const sale = c.sale * Math.exp(R.residSd * gauss(r)) * shockPrice;
      const owned = days + R.prepDays;
      profit += sale - c.purchase - c.refurb - owned * (c.purchase * inp.pctPerDay + inp.fixedPerDay);
      if (k < 200) allDays.push(days);
      const start = buyDay[i];
      const end = start + owned;
      grid.forEach((d, j) => { if (d >= start && d < end) cap[j] += c.purchase + c.refurb; });
    });
    profits.push(profit);
    if (k < 400) cap.forEach((v, j) => capRuns[j].push(v));
  }
  const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0; };
  return {
    runs, profits, p10: q(profits, 0.1), p50: q(profits, 0.5), p90: q(profits, 0.9), lossProb: profits.filter((p) => p < 0).length / runs,
    capital: grid.map((d, j) => ({ day: d, p10: q(capRuns[j], 0.1), p50: q(capRuns[j], 0.5), p90: q(capRuns[j], 0.9) })),
    medianDays: q(allDays, 0.5),
  };
}

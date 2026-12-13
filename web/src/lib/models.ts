// Rebuilds the Python models (data/models.py) from models.json. Feature names must match exactly;
// data/check_export.py holds the reference implementation and test cases.
import type { Meta, Models, Row } from "./types";

export interface CarInput {
  model: string; brand: string; segment: string; city: string; fuel: string; age_years: number;
  km_driven: number; owners: number; out_of_state: boolean; month: number; sale_month: number;
  heavy_refurb?: boolean; price_index?: number;
}

type F = Record<string, number>;

export function kmBand(m: Models, km: number): string {
  for (const b of m.features.km_bands) if (km >= b.lo && (b.hi == null || km < b.hi)) return b.name;
  return m.features.km_bands[m.features.km_bands.length - 1].name;
}

function common(m: Models, x: CarInput, f: F) {
  f[`owners=${x.owners >= 3 ? "3+" : x.owners}`] = 1;
  f[`city=${x.city}`] = 1;
  for (const b of m.features.delhi_diesel_bands)
    if (x.city === "Delhi NCR" && x.fuel === "Diesel" && x.age_years >= b.lo && x.age_years <= b.hi)
      f[`delhi_diesel_age=${b.name}`] = 1;
  if (x.out_of_state) {
    f.out_of_state = 1;
    f[`out_of_state_x_city=${x.city}`] = 1;
  }
}

const score = (lm: { intercept: number; coef: Record<string, number> }, f: F) =>
  Object.entries(f).reduce((s, [k, v]) => s + (lm.coef[k] ?? 0) * v, lm.intercept);

/** Fair (typical) listing price in rupees. */
export function fairPrice(m: Models, x: CarInput): number {
  const a = x.age_years;
  const cap = m.features.km_vs_normal_cap_10k;
  const f: F = { age: a, [`age_x_brand=${x.brand}`]: a, [`fuel=${x.fuel}`]: 1, [`month=${x.month}`]: 1, [`model=${x.model}`]: 1 };
  if (x.fuel === "Electric") f.ev_age_first3 = Math.min(a, 3);
  f.km_vs_normal_10k = Math.max(-cap, Math.min(cap, (x.km_driven - m.features.km_per_year_normal * Math.max(a, 0.5)) / 1e4));
  f.km_over_1lakh = x.km_driven > 100_000 ? 1 : 0;
  common(m, x, f);
  return Math.exp(score(m.fair_price, f));
}

/** Median days to sell at the given price index (listed ÷ fair). */
export function medianDays(m: Models, x: CarInput): number {
  return Math.exp(logDaysMu(m, x));
}

export function logDaysMu(m: Models, x: CarInput): number {
  const a = x.age_years;
  const s = x.segment;
  const b = kmBand(m, x.km_driven);
  const f: F = {
    [`segment=${s}`]: 1, [`km_band=${b}`]: 1, [`brand=${x.brand}`]: 1, [`sale_month=${x.sale_month}`]: 1,
    heavy_refurb: x.heavy_refurb ? 1 : 0, log_price_index: Math.log(x.price_index ?? 1),
  };
  if (m.features.compact_suv_segments.includes(s) && a >= 3 && a <= 5 && b === "30-60k") f.compact_suv_3to5yrs_30to60k = 1;
  const bodies: [string, boolean][] = [
    ["large_sedan", s === "large_sedan"], ["suv", m.features.suv_segments.includes(s)], ["hatch", s === "hatch"],
  ];
  for (const [body, ok] of bodies) if (ok) f[`${body}_x_city=${x.city}`] = 1;
  common(m, x, f);
  return score(m.days_to_sell, f);
}

/** Probability a car is sold within t days (log-normal model). */
export function probSoldBy(m: Models, x: CarInput, t: number): number {
  const z = (Math.log(t) - logDaysMu(m, x)) / m.days_to_sell.sigma;
  return normCdf(z);
}

export function normCdf(z: number): number {
  // Abramowitz–Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t *
    Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

// ---------------------------------------------------------------------------------------------


const monthOf = (iso: string) => +iso.slice(5, 7);
const plusDaysMonth = (iso: string, d: number) => new Date(Date.parse(iso) + d * 86_400_000).getUTCMonth() + 1;

/** Model input for a car in the data, optionally re-priced, re-dated or moved to another city. */
export function inputFromRow(r: Row, meta: Meta, o: { city?: string; priceIndex?: number; date?: string } = {}): CarInput {
  const city = o.city ?? r.city;
  const date = o.date ?? r.listed;
  const regState = r.regState ?? r.reg.slice(0, 2);
  const oos = city === r.city ? r.oos : !meta.cities[city].home_states.includes(regState) && regState !== "Un";
  return {
    model: r.model, brand: r.brand, segment: r.segment, city, fuel: r.fuel, age_years: r.age, km_driven: r.km,
    owners: r.owners, out_of_state: oos, month: monthOf(date), sale_month: plusDaysMonth(date, 14),
    price_index: o.priceIndex ?? r.pi,
  };
}

export type PriceTag = "Great" | "Good" | "Fair" | "High";
/** Listing-price tag from price index (listed ÷ fair). */
export function priceTag(pi: number): PriceTag {
  if (pi <= 0.96) return "Great";
  if (pi <= 1.0) return "Good";
  if (pi <= 1.05) return "Fair";
  return "High";
}
export const TAG_TONE: Record<PriceTag, string> = { Great: "text-good border-good/60", Good: "text-good border-good/40", Fair: "text-warn border-warn/50", High: "text-bad border-bad/60" };

/** Days multiplier when the price index moves from a to b (elasticity from the days model). */
export const daysRatio = (m: Models, piFrom: number, piTo: number) =>
  Math.exp(m.days_to_sell.coef.log_price_index * Math.log(piTo / piFrom));

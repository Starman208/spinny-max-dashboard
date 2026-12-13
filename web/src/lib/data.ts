import type { SpinnyRaw, Curves, Dataset, Meta, Models, Row, Cars24Raw } from "./types";

const dayMs = 86_400_000;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / dayMs);

async function getJson<T>(source: string, file: string): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/${source}/${file}`);
  if (!res.ok) throw new Error(`Could not load ${file} (${res.status})`);
  return res.json() as Promise<T>;
}

export async function loadDataset(source: "sim" | "live" = "sim"): Promise<Dataset> {
  const [sp, c24, meta, models, curves, method] = await Promise.all([
    getJson<SpinnyRaw[]>(source, "spinny.json"),
    getJson<Cars24Raw[]>(source, "cars24.json"),
    getJson<Meta>(source, "meta.json"),
    getJson<Models>(source, "models.json"),
    getJson<Curves>(source, "km_curves.json"),
    getJson<unknown>(source, "method.json"),
  ]);
  const snap = meta.snapshot_date;
  const rows: Row[] = [
    ...sp.map((c): Row => ({
      id: c.id, platform: "Spinny", city: c.city, hub: c.hub, brand: c.brand, model: c.model, variant: c.variant,
      segment: c.segment, year: c.year, age: c.age, fuel: c.fuel, km: c.km, owners: c.owners, reg: c.reg, oos: c.oos,
      listed: c.listed, end: c.sold, sold: c.status === "sold", live: c.status !== "sold",
      firstPrice: c.first_price, price: c.price, fair: c.fair, pi: c.pi, days: c.days,
      ageOnSite: c.status === "sold" ? (c.days ?? 0) : daysBetween(c.listed, snap),
      purchase: c.purchase, refurb: c.refurb, salePrice: c.sale_price, cuts: c.cuts, status: c.status, stockIn: c.stock_in,
      expDays: c.exp_days, regState: c.reg_state, imputed: c.imputed,
    })),
    ...c24.map((s): Row => ({
      id: s.id, platform: "Cars24", city: s.city, hub: s.hub, brand: s.brand, model: s.model, variant: s.variant,
      segment: s.segment, year: s.year, age: s.age, fuel: s.fuel, km: s.km, owners: s.owners, reg: s.reg, oos: s.oos,
      listed: s.first_seen, end: s.status === "delisted" ? s.last_seen : null, sold: s.status === "delisted",
      live: s.status === "live", firstPrice: s.first_price, price: s.price, fair: s.fair, pi: s.pi,
      days: s.status === "delisted" ? s.days : null, ageOnSite: s.days, status: s.status, imputed: s.imputed,
    })),
  ];
  return { meta, models, curves, rows, method };
}

/** Holding cost of one car for a number of days (rupees). */
export function holdingCost(purchase: number, days: number, h: { pctPerDay: number; fixedPerDay: number }) {
  return days * (purchase * h.pctPerDay + h.fixedPerDay);
}

export function grossMargin(r: Row): number | null {
  if (r.platform !== "Spinny" || !r.sold || !r.salePrice || r.purchase == null) return null;
  return r.salePrice - r.purchase - (r.refurb ?? 0);
}

/** Days the business owned the car: stock-in to sale (sold) or to the snapshot (live). */
export function daysOwned(r: Row, snapshot: string): number {
  if (!r.stockIn) return 0;
  return daysBetween(r.stockIn, r.sold && r.end ? r.end : snapshot);
}

/** Net margin after holding cost (₹), Spinny sold cars only. */
export function netMargin(r: Row, snapshot: string, h: { pctPerDay: number; fixedPerDay: number }): number | null {
  const g = grossMargin(r);
  if (g == null) return null;
  return g - holdingCost(r.purchase!, daysOwned(r, snapshot), h);
}

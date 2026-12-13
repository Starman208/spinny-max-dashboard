import type { Platform, Row } from "./types";

export type PlatformChoice = "Cars24" | "Spinny" | "both";

export interface Filters {
  cities: string[]; hubs: string[]; brands: string[]; models: string[]; segments: string[];
  fuels: string[]; owners: string[];            // "1" | "2" | "3+"
  year: [number, number]; km: [number, number]; priceLakh: [number, number];
  platform: PlatformChoice;
  date: [string, string];                       // sold / delisted between (live stock always included)
}

export interface Bounds { year: [number, number]; km: [number, number]; priceLakh: [number, number]; date: [string, string] }

export function defaultFilters(b: Bounds): Filters {
  return {
    cities: [], hubs: [], brands: [], models: [], segments: [], fuels: [], owners: [],
    year: [...b.year], km: [...b.km], priceLakh: [...b.priceLakh], platform: "both", date: [...b.date],
  };
}

export function computeBounds(rows: Row[], window: [string, string]): Bounds {
  let y0 = Infinity, y1 = -Infinity, p1 = 0, k1 = 0;
  for (const r of rows) {
    y0 = Math.min(y0, r.year); y1 = Math.max(y1, r.year);
    p1 = Math.max(p1, r.firstPrice); k1 = Math.max(k1, r.km);
  }
  return {
    year: [y0, y1], km: [0, Math.ceil(k1 / 10_000) * 10_000],
    priceLakh: [0, Math.ceil(p1 / 1e5 / 5) * 5], date: window,
  };
}

const inList = (list: string[], v: string) => list.length === 0 || list.includes(v);

/** Every filter except platform and date: "which cars". */
export function matchesCar(r: Row, f: Filters): boolean {
  const own = r.owners >= 3 ? "3+" : String(r.owners);
  return (
    inList(f.cities, r.city) && inList(f.hubs, r.hub) && inList(f.brands, r.brand) && inList(f.models, r.model) &&
    inList(f.segments, r.segment) && inList(f.fuels, r.fuel) && inList(f.owners, own) &&
    r.year >= f.year[0] && r.year <= f.year[1] && r.km >= f.km[0] && r.km <= f.km[1] &&
    r.firstPrice / 1e5 >= f.priceLakh[0] && r.firstPrice / 1e5 <= f.priceLakh[1]
  );
}

export const platformOk = (p: Platform, f: Filters) => f.platform === "both" || f.platform === p;

/** Sold in the period, or live at the snapshot. */
export const inPeriod = (r: Row, f: Filters) => r.live || (r.end != null && r.end >= f.date[0] && r.end <= f.date[1]);

/** Listed in the period (for "still unsold" curves and sell-through, which follow a listing cohort). */
export const listedInPeriod = (r: Row, f: Filters) => r.listed >= f.date[0] && r.listed <= f.date[1];

export function applyFilters(rows: Row[], f: Filters, opts: { platform?: boolean; date?: boolean } = {}): Row[] {
  const usePlat = opts.platform ?? true;
  const useDate = opts.date ?? true;
  return rows.filter((r) => matchesCar(r, f) && (!usePlat || platformOk(r.platform, f)) && (!useDate || inPeriod(r, f)));
}

export function activeFilterCount(f: Filters, b: Bounds): number {
  let n = [f.cities, f.hubs, f.brands, f.models, f.segments, f.fuels, f.owners].filter((l) => l.length).length;
  const ne = (a: [unknown, unknown], c: [unknown, unknown]) => a[0] !== c[0] || a[1] !== c[1];
  if (ne(f.year, b.year)) n++;
  if (ne(f.km, b.km)) n++;
  if (ne(f.priceLakh, b.priceLakh)) n++;
  if (ne(f.date, b.date)) n++;
  if (f.platform !== "both") n++;
  return n;
}

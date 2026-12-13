// Shapes of the JSON files written by data/export.py

export interface SpinnyRaw {
  id: string; city: string; hub: string; brand: string; model: string; variant: string; segment: string;
  year: number; age: number; fuel: string; trans: string; km: number; owners: number; reg: string;
  reg_state: string; oos: boolean; colour: string; stock_in: string; purchase: number; refurb: number;
  listed: string; first_price: number; price: number; status: "sold" | "live" | "reserved";
  sold: string | null; sale_price: number | null; days: number | null; from_hub: string | null;
  fair: number; pi: number; exp_days: number; exp_days_fair: number; imputed: boolean;
  cuts: [string, number][];
}

export interface Cars24Raw {
  id: string; city: string; hub: string; brand: string; model: string; variant: string; segment: string;
  year: number; age: number; fuel: string; trans: string; km: number; owners: number; reg: string;
  oos: boolean; first_seen: string; last_seen: string; first_price: number; price: number;
  status: "live" | "delisted"; days: number; fair: number; pi: number; imputed: boolean;
}

export type Platform = "Spinny" | "Cars24";

/** One car on either platform, in a common shape. Cars24 "sold" = delisted (a proxy). */
export interface Row {
  id: string; platform: Platform; city: string; hub: string; brand: string; model: string; variant: string;
  segment: string; year: number; age: number; fuel: string; km: number; owners: number; reg: string;
  oos: boolean;
  listed: string;            // listed date (Spinny) / first seen (Cars24)
  end: string | null;        // sold date (Spinny) / last seen if delisted (Cars24)
  sold: boolean;             // sold (Spinny) or delisted (Cars24)
  live: boolean;             // live or reserved at the snapshot
  firstPrice: number; price: number; fair: number; pi: number;
  days: number | null;       // days to sell / days on site for sold rows
  ageOnSite: number;         // days since listing at snapshot (live) or days to sell (sold)
  // Spinny only
  purchase?: number; refurb?: number; salePrice?: number | null; cuts?: [string, number][]; stockIn?: string;
  status: string; expDays?: number; regState?: string; imputed: boolean;
}

export interface CityMeta { home_states: string[]; hubs: { name: string; state: string; capacity: number }[] }
export interface Meta {
  data_source: string; title: string; subtitle: string; window_start: string; window_end: string;
  snapshot_date: string; assumptions: { annual_target: number | null; last_year_sales: number | null };
  brands: Record<string, { rare: boolean }>;
  segments: Record<string, { label: string }>;
  models: Record<string, { brand: string; segment: string; new_price_lakh: number; fuels: string[]; variants: string[] }>;
  cities: Record<string, CityMeta>;
  cars24_hubs: Record<string, string[]>;
  city_distance_km: Record<string, Record<string, number>>;
  transport: Record<string, number>;
  holding_cost: { pct_of_purchase_per_day: number; fixed_inr_per_day: number };
  rto_codes: Record<string, unknown>;
}

export interface LinearModel { intercept: number; coef: Record<string, number>; metrics: Record<string, number>; sigma?: number }
export interface Models {
  fair_price: LinearModel; days_to_sell: LinearModel & { sigma: number };
  elasticity: { coef_log_price_index: number; ci99: [number, number]; plain: string };
  features: {
    km_bands: { lo: number; hi: number | null; name: string }[]; km_per_year_normal: number;
    km_vs_normal_cap_10k: number; suv_segments: string[]; compact_suv_segments: string[];
    delhi_diesel_bands: { lo: number; hi: number; name: string }[]; sale_month_offset_days: number;
  };
  empirical: Record<string, unknown>;
}

export interface Curve { n: number; events: number; median_days: number | null; survival: number[] }
export interface Curves { horizon_days: number; platform: Record<string, Curve>; segment: Record<string, Curve | null> }

export interface Dataset {
  meta: Meta; models: Models; curves: Curves; rows: Row[]; method: unknown;
}

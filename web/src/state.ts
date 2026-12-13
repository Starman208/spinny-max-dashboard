import { createContext, useContext } from "react";
import type { Bounds, Filters } from "./lib/filters";
import type { Dataset } from "./lib/types";

export interface Settings {
  annualTarget: number | null;    // assumption, editable; null until a Spinny target is entered
  holdPctPerDay: number;          // holding cost as share of purchase price per day
  holdFixedPerDay: number;        // ₹ per car per day
}

export interface AppState {
  data: Dataset; filters: Filters; setFilters: (f: Filters) => void; bounds: Bounds;
  settings: Settings; setSettings: (s: Settings) => void;
}

export const AppCtx = createContext<AppState | null>(null);
export function useApp(): AppState {
  const v = useContext(AppCtx);
  if (!v) throw new Error("AppCtx missing");
  return v;
}

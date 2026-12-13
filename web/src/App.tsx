import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import Header, { TABS, type TabId } from "./components/Header";
import FilterBar from "./components/FilterBar";
import { loadDataset } from "./lib/data";
import { computeBounds, defaultFilters, type Filters } from "./lib/filters";
import type { Dataset } from "./lib/types";
import { AppCtx, type Settings } from "./state";
import { loadPlotly } from "./components/Plot";
import { fmtDate } from "./lib/format";

const Overview = lazy(() => import("./tabs/Overview"));
const Demand = lazy(() => import("./tabs/Demand"));
const Pricing = lazy(() => import("./tabs/Pricing"));
const Compare = lazy(() => import("./tabs/Compare"));
const Procurement = lazy(() => import("./tabs/Procurement"));
const Logistics = lazy(() => import("./tabs/Logistics"));
const Data = lazy(() => import("./tabs/Data"));
const Method = lazy(() => import("./tabs/Method"));

const tabFromHash = (): TabId => {
  const h = window.location.hash.replace("#", "");
  return (TABS.find((t) => t.id === h)?.id ?? "overview") as TabId;
};

export default function App() {
  const [data, setData] = useState<Dataset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTabState] = useState<TabId>(tabFromHash);
  const [filters, setFilters] = useState<Filters | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    loadPlotly(); // warm up the chart library while data loads
    loadDataset("sim")
      .then((d) => {
        setData(d);
        setFilters(defaultFilters(computeBounds(d.rows, [d.meta.window_start, d.meta.window_end])));
        setSettings({
          annualTarget: d.meta.assumptions.annual_target,
          holdPctPerDay: d.meta.holding_cost.pct_of_purchase_per_day,
          holdFixedPerDay: d.meta.holding_cost.fixed_inr_per_day,
        });
      })
      .catch((e: Error) => setError(e.message));
    const onHash = () => setTabState(tabFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const setTab = (t: TabId) => {
    window.location.hash = t;
    setTabState(t);
    window.scrollTo({ top: 0 });
  };
  const bounds = useMemo(
    () => (data ? computeBounds(data.rows, [data.meta.window_start, data.meta.window_end]) : null),
    [data],
  );

  if (error) return <div className="p-6 text-bad">Could not load data: {error}</div>;
  if (!data || !filters || !settings || !bounds)
    return (
      <div className="grid min-h-screen place-items-center text-sm text-muted">
        <div className="text-center">
          <div className="mb-2 text-gold">Luxury Stock Intelligence</div>
          Loading simulated data…
        </div>
      </div>
    );

  return (
    <AppCtx.Provider value={{ data, filters, setFilters, bounds, settings, setSettings }}>
      <Header meta={data.meta} tab={tab} setTab={setTab} />
      <FilterBar rows={data.rows} meta={data.meta} filters={filters} setFilters={setFilters} bounds={bounds}
        mode={tab === "procurement" || tab === "method" ? "hidden" : tab === "logistics" || tab === "compare" ? "noPlatform" : "full"}
        note={tab === "method" ? "How this was built, how accurate it is, and what it can't tell you." : tab === "procurement" ? "The simulator uses its own inputs below (the global filters don't apply here)." : tab === "logistics" ? "Spinny owned stock only" : "Always compares both platforms"} />
      <main className="mx-auto max-w-7xl px-3 py-4 sm:px-4 sm:py-6">
        <Suspense fallback={<div className="p-6 text-sm text-muted">Loading…</div>}>
          {tab === "overview" && <Overview />}
          {tab === "demand" && <Demand />}
          {tab === "pricing" && <Pricing />}
          {tab === "compare" && <Compare />}
          {tab === "procurement" && <Procurement />}
          {tab === "logistics" && <Logistics />}
          {tab === "data" && <Data />}
          {tab === "method" && <Method />}
        </Suspense>
      </main>
      <footer className="mx-auto max-w-7xl px-4 pb-8 text-[11px] leading-relaxed text-dim">
        Simulated data modelled on public listings ({fmtDate(data.meta.window_start)} – {fmtDate(data.meta.window_end)}, live stock as of{" "}
        {fmtDate(data.meta.snapshot_date)}). Not real Spinny or Cars24 figures. Built with Claude Code: data generation, cleaning,
        modelling and dashboard.
      </footer>
    </AppCtx.Provider>
  );
}

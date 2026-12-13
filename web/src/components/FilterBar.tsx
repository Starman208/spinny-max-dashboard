import { useEffect, useMemo, useRef, useState } from "react";
import type { Bounds, Filters, PlatformChoice } from "../lib/filters";
import { activeFilterCount, defaultFilters } from "../lib/filters";
import type { Meta, Row } from "../lib/types";
import { fmtKmShort } from "../lib/format";
import { Segmented } from "./ui";

function MultiSelect({ label, options, value, onChange, format }: {
  label: string; options: string[]; value: string[]; onChange: (v: string[]) => void; format?: (s: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const f = format ?? ((s: string) => s);
  const summary = value.length === 0 ? "All" : value.length === 1 ? f(value[0]) : `${value.length} selected`;
  return (
    <div className="relative" ref={ref}>
      <span className="mb-1 block text-[11px] uppercase tracking-wide text-muted">{label}</span>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm ${
          value.length ? "border-gold/60 text-gold" : "border-line text-text"
        } bg-panel2`}
      >
        <span className="truncate">{summary}</span>
        <span className="text-muted">▾</span>
      </button>
      {open && (
        <div className="absolute z-30 mt-1 max-h-72 w-full min-w-[220px] overflow-auto rounded-lg border border-line bg-panel2 p-1 shadow-2xl">
          <div className="flex justify-between px-2 py-1 text-xs">
            <button type="button" className="text-gold" onClick={() => onChange([])}>Clear</button>
            <button type="button" className="text-muted" onClick={() => setOpen(false)}>Done</button>
          </div>
          {options.map((o) => {
            const on = value.includes(o);
            return (
              <label key={o} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-white/5">
                <input
                  type="checkbox"
                  className="accent-[#b8502a]"
                  checked={on}
                  onChange={() => onChange(on ? value.filter((v) => v !== o) : [...value, o])}
                />
                <span className="truncate">{f(o)}</span>
              </label>
            );
          })}
          {options.length === 0 && <div className="px-2 py-2 text-xs text-muted">No options for current filters</div>}
        </div>
      )}
    </div>
  );
}

export function DualRange({ label, min, max, step, value, onChange, format }: {
  label: string; min: number; max: number; step: number; value: [number, number];
  onChange: (v: [number, number]) => void; format: (n: number) => string;
}) {
  const pct = (v: number) => ((v - min) / (max - min || 1)) * 100;
  return (
    <div>
      <div className="mb-1 flex justify-between text-[11px] uppercase tracking-wide text-muted">
        <span>{label}</span>
        <span className="tabular normal-case text-text">{format(value[0])} – {format(value[1])}</span>
      </div>
      <div className="dual">
        <div className="track" />
        <div className="fill" style={{ left: `${pct(value[0])}%`, width: `${pct(value[1]) - pct(value[0])}%` }} />
        <input type="range" aria-label={`${label} minimum`} min={min} max={max} step={step} value={value[0]}
          onChange={(e) => onChange([Math.min(+e.target.value, value[1]), value[1]])} />
        <input type="range" aria-label={`${label} maximum`} min={min} max={max} step={step} value={value[1]}
          onChange={(e) => onChange([value[0], Math.max(+e.target.value, value[0])])} />
      </div>
    </div>
  );
}

export default function FilterBar({ rows, meta, filters, setFilters, bounds, mode = "full", note }: {
  rows: Row[]; meta: Meta; filters: Filters; setFilters: (f: Filters) => void; bounds: Bounds;
  mode?: "full" | "noPlatform" | "hidden"; note?: string;
}) {
  const [open, setOpen] = useState(false);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters({ ...filters, [k]: v });
  const opts = useMemo(() => {
    const uniq = (xs: string[]) => Array.from(new Set(xs)).sort();
    const cityOk = (r: Row) => !filters.cities.length || filters.cities.includes(r.city);
    const brandOk = (r: Row) => !filters.brands.length || filters.brands.includes(r.brand);
    const segOk = (r: Row) => !filters.segments.length || filters.segments.includes(r.segment);
    const platOk = (r: Row) => filters.platform === "both" || r.platform === filters.platform;
    return {
      cities: Object.keys(meta.cities),
      hubs: uniq(rows.filter((r) => cityOk(r) && platOk(r)).map((r) => r.hub)),
      brands: Object.keys(meta.brands),
      models: uniq(rows.filter((r) => brandOk(r) && segOk(r)).map((r) => r.model)),
      segments: Object.keys(meta.segments),
      fuels: ["Petrol", "Diesel", "Hybrid", "Electric"],
    };
  }, [rows, meta, filters.cities, filters.brands, filters.segments, filters.platform]);
  const n = activeFilterCount(filters, bounds);
  const monthOpts = useMemo(() => {
    const out: string[] = [];
    let d = new Date(bounds.date[0] + "T00:00:00Z");
    const end = new Date(bounds.date[1] + "T00:00:00Z");
    while (d <= end) { out.push(d.toISOString().slice(0, 10)); d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); }
    return out;
  }, [bounds.date]);
  const monthEnd = (s: string) => {
    const d = new Date(s + "T00:00:00Z");
    const e = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
    const iso = e.toISOString().slice(0, 10);
    return iso > bounds.date[1] ? bounds.date[1] : iso;
  };
  const mLabel = (s: string) => new Date(s + "T00:00:00Z").toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });

  if (mode === "hidden") {
    return (
      <div className="border-b border-line bg-panel/95 backdrop-blur">
        <p className="mx-auto max-w-7xl px-4 py-2.5 text-xs text-muted">{note}</p>
      </div>
    );
  }
  return (
    <div className="border-b border-line bg-panel/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-4 py-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex items-center gap-2 rounded-lg border border-line bg-panel px-3 py-1.5 text-sm shadow-card"
        >
          <span>Filters</span>
          {n > 0 && <span className="rounded-full bg-gold px-1.5 text-xs font-semibold text-white">{n}</span>}
          <span className="text-muted">{open ? "▴" : "▾"}</span>
        </button>
        {mode === "noPlatform" ? <span className="text-xs text-muted">{note}</span> : <Segmented<PlatformChoice>
          label="Platform"
          value={filters.platform}
          onChange={(v) => set("platform", v)}
          options={[{ value: "both", label: "Both" }, { value: "Cars24", label: "Cars24 owned" }, { value: "Spinny", label: "Spinny" }]}
        />}
        {n > 0 && (
          <button type="button" className="text-xs text-gold underline-offset-2 hover:underline" onClick={() => setFilters(defaultFilters(bounds))}>
            Reset all
          </button>
        )}
      </div>
      {open && (
        <div className="mx-auto grid max-w-7xl grid-cols-2 gap-x-3 gap-y-3 px-4 pb-4 lg:grid-cols-4">
          <MultiSelect label="City" options={opts.cities} value={filters.cities} onChange={(v) => setFilters({ ...filters, cities: v, hubs: [] })} />
          <MultiSelect label="Hub" options={opts.hubs} value={filters.hubs} onChange={(v) => set("hubs", v)} />
          <MultiSelect label="Brand" options={opts.brands} value={filters.brands} onChange={(v) => setFilters({ ...filters, brands: v, models: [] })} />
          <MultiSelect label="Segment" options={opts.segments} value={filters.segments} onChange={(v) => setFilters({ ...filters, segments: v, models: [] })}
            format={(s) => meta.segments[s]?.label ?? s} />
          <MultiSelect label="Model" options={opts.models} value={filters.models} onChange={(v) => set("models", v)} />
          <MultiSelect label="Fuel" options={opts.fuels} value={filters.fuels} onChange={(v) => set("fuels", v)} />
          <MultiSelect label="Owners" options={["1", "2", "3+"]} value={filters.owners} onChange={(v) => set("owners", v)}
            format={(s) => (s === "1" ? "1st owner" : s === "2" ? "2nd owner" : "3rd+ owner")} />
          <div className="col-span-2 lg:col-span-1">
            <span className="mb-1 block text-[11px] uppercase tracking-wide text-muted">Sold / delisted between</span>
            <div className="flex items-center gap-2">
              <select aria-label="Period start" className="w-full rounded-lg border border-line bg-panel2 px-2 py-2 text-sm"
                value={filters.date[0].slice(0, 8) + "01"} onChange={(e) => set("date", [e.target.value, filters.date[1] < e.target.value ? monthEnd(e.target.value) : filters.date[1]])}>
                {monthOpts.map((m) => <option key={m} value={m}>{mLabel(m)}</option>)}
              </select>
              <span className="text-muted">–</span>
              <select aria-label="Period end" className="w-full rounded-lg border border-line bg-panel2 px-2 py-2 text-sm"
                value={filters.date[1].slice(0, 8) + "01"} onChange={(e) => set("date", [filters.date[0] > e.target.value ? e.target.value : filters.date[0], monthEnd(e.target.value)])}>
                {monthOpts.map((m) => <option key={m} value={m}>{mLabel(m)}</option>)}
              </select>
            </div>
          </div>
          <div className="col-span-2 lg:col-span-1"><DualRange label="Model year" min={bounds.year[0]} max={bounds.year[1]} step={1} value={filters.year}
            onChange={(v) => set("year", v)} format={String} /></div>
          <div className="col-span-2 lg:col-span-1"><DualRange label="Km driven" min={bounds.km[0]} max={bounds.km[1]} step={5000} value={filters.km}
            onChange={(v) => set("km", v)} format={fmtKmShort} /></div>
          <div className="col-span-2 lg:col-span-1"><DualRange label="Listed price (₹ lakh)" min={bounds.priceLakh[0]} max={bounds.priceLakh[1]} step={1} value={filters.priceLakh}
            onChange={(v) => set("priceLakh", v)} format={(n) => `${n} L`} /></div>
          <p className="col-span-2 self-end text-[11px] leading-snug text-dim lg:col-span-1">
            Live stock is always included. The period applies to sold (Cars24) and delisted (Spinny) cars.
          </p>
          <button type="button" onClick={() => setOpen(false)} className="col-span-2 rounded-lg bg-gold py-2 text-sm font-semibold text-white lg:hidden">
            Show results
          </button>
        </div>
      )}
    </div>
  );
}

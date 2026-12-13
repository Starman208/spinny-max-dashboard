import { useMemo } from "react";
import type { Data } from "plotly.js";
import { useApp } from "../state";
import { applyFilters, matchesCar, inPeriod, defaultFilters } from "../lib/filters";
import { daysBetween, grossMargin, netMargin } from "../lib/data";
import { groupBy, mean, median, monthsBetween, ym } from "../lib/stats";
import { fmtDays, fmtINR, fmtInt, fmtMonth, fmtPct, fmtSignedPct } from "../lib/format";
import { matchCars24 } from "../lib/compare";
import { ageingCapital, fastestCell, localMismatch, type Insight } from "../lib/insights";
import { C, platformColor } from "../lib/theme";
import { Card, ChartCard, Kpi } from "../components/ui";
import type { Platform, Row } from "../lib/types";

const AGEING_DAYS = 45;

export default function Overview() {
  const { data, filters, settings, setSettings, bounds } = useApp();
  // the annual target is company-wide: only grade the run-rate when no car filter narrows the view
  const narrowed = JSON.stringify({ ...filters, platform: "both", date: null }) !== JSON.stringify({ ...defaultFilters(bounds), date: null });
  const snap = data.meta.snapshot_date;
  const hold = { pctPerDay: settings.holdPctPerDay, fixedPerDay: settings.holdFixedPerDay };
  const showSp = filters.platform !== "Cars24";
  const showC24 = filters.platform !== "Spinny";

  const rows = useMemo(() => applyFilters(data.rows, filters), [data.rows, filters]);
  const sp = useMemo(() => rows.filter((r) => r.platform === "Spinny"), [rows]);
  const c24 = useMemo(() => rows.filter((r) => r.platform === "Cars24"), [rows]);
  const soldS = sp.filter((r) => r.sold);
  const liveS = sp.filter((r) => r.live);
  const soldC = c24.filter((r) => r.sold);
  const liveC = c24.filter((r) => r.live);

  const periodDays = daysBetween(filters.date[0], filters.date[1]) + 1;
  const runRate = (soldS.length / periodDays) * 365;
  const gm = soldS.map((r) => grossMargin(r)! / r.salePrice!);
  const nm = soldS.map((r) => netMargin(r, snap, hold)! / r.salePrice!);
  const ageing = liveS.filter((r) => r.ageOnSite > AGEING_DAYS);

  // price gap vs comparable Cars24 cars: uses both platforms whatever the platform toggle says
  const gap = useMemo(() => {
    const c24All = data.rows.filter((r) => r.platform === "Cars24" && matchesCar(r, filters) && inPeriod(r, filters));
    const pairs = matchCars24(sp.length ? sp : data.rows.filter((r) => r.platform === "Spinny" && matchesCar(r, filters) && inPeriod(r, filters)), c24All);
    return { pairs, med: median(pairs.map((p) => p.gap)) };
  }, [data.rows, filters, sp]);

  // ---- city / hub cards
  const primary: Platform = showSp ? "Spinny" : "Cars24";
  const cityStats = useMemo(() => {
    const prim = rows.filter((r) => r.platform === primary);
    const overall = median(prim.filter((r) => r.sold).map((r) => r.days!));
    const out = Object.keys(data.meta.cities)
      .filter((c) => !filters.cities.length || filters.cities.includes(c))
      .map((city) => {
        const rs = prim.filter((r) => r.city === city);
        const sold = rs.filter((r) => r.sold);
        const hubs = Array.from(groupBy(rs, (r) => r.hub)).map(([hub, hr]) => {
          const cap = data.meta.cities[city].hubs.find((h) => h.name === hub)?.capacity;
          return { hub, sold: hr.filter((r) => r.sold).length, med: median(hr.filter((r) => r.sold).map((r) => r.days!)),
                   live: hr.filter((r) => r.live).length, cap: primary === "Spinny" ? cap : undefined };
        }).sort((a, b) => b.sold - a.sold);
        const c24Med = median(c24.filter((r) => r.city === city && r.sold).map((r) => r.days!));
        return { city, sold: sold.length, med: median(sold.map((r) => r.days!)), live: rs.filter((r) => r.live).length, hubs, c24Med };
      });
    return { out, overall };
  }, [rows, c24, primary, data.meta.cities, filters.cities]);

  // ---- monthly trend
  const months = monthsBetween(filters.date[0], filters.date[1]);
  const plats: Platform[] = [...(showSp ? ["Spinny" as const] : []), ...(showC24 ? ["Cars24" as const] : [])];
  const byMonth = (p: Platform) => {
    const sold = (p === "Spinny" ? soldS : soldC);
    const g = groupBy(sold, (r) => ym(r.end!));
    return months.map((m) => ({ m, n: g.get(m)?.length ?? 0, med: median((g.get(m) ?? []).map((r) => r.days!)) }));
  };
  const series = plats.map((p) => ({ p, pts: byMonth(p) }));
  const volData: Data[] = series.map(({ p, pts }) => ({
    type: "bar", name: p === "Cars24" ? "Cars24 (delisted)" : "Spinny sold", x: pts.map((d) => fmtMonth(d.m)), y: pts.map((d) => d.n),
    marker: { color: platformColor(p), line: { color: C.ink, width: 1 } },
    hovertemplate: `%{x}<br>${p === "Cars24" ? "Delisted" : "Sold"}: %{y}<extra></extra>`,
  }));
  const daysData: Data[] = series.map(({ p, pts }) => ({
    type: "scatter", mode: "lines+markers", name: p, x: pts.map((d) => fmtMonth(d.m)), y: pts.map((d) => d.med),
    line: { color: platformColor(p), width: 2 }, marker: { size: 8, color: platformColor(p), line: { color: C.panel, width: 2 } },
    hovertemplate: `%{x}<br>${p} median: %{y:.0f} days<extra></extra>`,
  }));
  const main = series[0]?.pts ?? [];
  const avg = mean(main.map((d) => d.n)) ?? 0;
  const peak = main.reduce((a, b) => (b.n > a.n ? b : a), main[0] ?? { m: "", n: 0, med: null });
  const low = main.reduce((a, b) => (b.n < a.n ? b : a), main[0] ?? { m: "", n: 0, med: null });
  const withMed = main.filter((d) => d.med != null && d.n >= 5);
  const fastM = withMed.reduce<typeof withMed[number] | null>((a, b) => (!a || b.med! < a.med! ? b : a), null);
  const slowM = withMed.reduce<typeof withMed[number] | null>((a, b) => (!a || b.med! > a.med! ? b : a), null);

  // ---- insights
  const insights: Insight[] = useMemo(() => {
    const sold = showSp ? soldS : soldC;
    return [fastestCell(sold, showSp), localMismatch(sold, showSp), showSp ? ageingCapital(liveS, AGEING_DAYS) : null].filter(
      (x): x is Insight => x != null,
    );
  }, [soldS, soldC, liveS, showSp]);

  const targetPct = settings.annualTarget ? runRate / settings.annualTarget : null;
  const csvRows = () => rows.map(csvRow);

  return (
    <div className="space-y-4">
      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {showSp ? (
          <>
            <Kpi label="Cars sold" value={fmtInt(soldS.length)} sub={`${months.length}-month period · Spinny owned`} />
            <div className="rounded-xl border border-line bg-panel px-4 py-3">
              <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted">
                Run-rate vs target
                <span className="rounded border border-gold/40 px-1 text-[9px] normal-case tracking-normal text-gold">assumption</span>
              </div>
              <div className={`tabular mt-1 text-2xl font-semibold sm:text-[28px] ${targetPct == null ? "text-dim" : narrowed ? "text-text" : targetPct >= 1 ? "text-good" : targetPct >= 0.85 ? "text-warn" : "text-bad"}`}>
                {targetPct == null ? "—" : fmtPct(targetPct, 0)}
              </div>
              <label className="mt-0.5 flex items-center gap-1 text-xs text-muted">
                {fmtInt(runRate)}/yr vs
                <input
                  type="number" min={100} step={50} value={settings.annualTarget ?? ""} placeholder="target" aria-label="Annual target (cars)"
                  onChange={(e) => setSettings({ ...settings, annualTarget: +e.target.value > 0 ? +e.target.value : null })}
                  className="w-16 rounded border border-line bg-panel2 px-1 py-0.5 text-text"
                />
              </label>
              {settings.annualTarget == null ? <div className="text-[11px] text-gold">[SPINNY DATA NEEDED] Enter Spinny Max's annual target</div>
                : narrowed && <div className="text-[11px] text-dim">Selection's share of the company-wide target</div>}
            </div>
            <Kpi label="Median days to sell" value={fmtDays(median(soldS.map((r) => r.days!)))} sub={`P90 ${fmtDays(quant(soldS, 0.9))}`} />
            <Kpi label="Gross / net margin" value={<>{fmtPct(mean(gm), 1)} <span className="text-base text-muted">/ {fmtPct(mean(nm), 1)}</span></>}
              sub="Net = after holding cost" />
            <Kpi label="Live stock" value={fmtInt(liveS.length)} sub={`${liveS.filter((r) => r.status === "reserved").length} reserved · ${fmtINR(liveS.reduce((s, r) => s + r.purchase!, 0))} at cost`} />
            <Kpi label={`Ageing > ${AGEING_DAYS} days`} value={fmtInt(ageing.length)} tone={ageing.length ? "warn" : "good"}
              sub={ageing.length ? `${fmtPct(ageing.length / Math.max(liveS.length, 1), 0)} of live stock` : "None"} />
            <Kpi label="Cars24 price vs Spinny" value={fmtSignedPct(gap.med)} sub={`median over ${gap.pairs.length} comparable cars`} />
            <Kpi label="Live Cars24 listings" value={fmtInt(liveC.length)} sub={showC24 ? `${fmtInt(soldC.length)} delisted in period` : "Switch platform to Both to compare"} />
          </>
        ) : (
          <>
            <Kpi label="Cars24 delisted" value={fmtInt(soldC.length)} sub="Proxy for sold" />
            <Kpi label="Median days on site" value={fmtDays(median(soldC.map((r) => r.days!)))} sub="Delisted listings" />
            <Kpi label="Live Cars24 listings" value={fmtInt(liveC.length)} />
            <Kpi label="Cars24 price vs Spinny" value={fmtSignedPct(gap.med)} sub={`median over ${gap.pairs.length} comparable cars`} />
          </>
        )}
      </div>

      {/* Insights */}
      <div className="grid gap-3 md:grid-cols-3">
        {insights.map((i) => (
          <div key={i.title} className="rounded-xl border border-line bg-panel2 p-4">
            <div className={`mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide ${i.tone === "good" ? "text-good" : i.tone === "warn" ? "text-warn" : "text-gold"}`}>
              <span aria-hidden>{i.tone === "good" ? "▲" : i.tone === "warn" ? "!" : "•"}</span>
              {i.title}
            </div>
            <p className="text-sm leading-snug text-text">{i.body}</p>
          </div>
        ))}
        {insights.length === 0 && <p className="text-sm text-muted">Not enough cars in this selection for automatic insights (need 8+ per group).</p>}
      </div>

      {/* City / hub cards */}
      <Card
        title={`Cities and hubs · median days to sell (${primary === "Spinny" ? "Spinny owned" : "Cars24, delisted"})`}
        subtitle={`Faster / slower = at least 10% away from the overall median of ${fmtDays(cityStats.overall)}.`}
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cityStats.out.map((c) => {
            const rel = c.med != null && cityStats.overall ? c.med / cityStats.overall : 1;
            const tone = rel <= 0.9 ? "good" : rel >= 1.1 ? "warn" : null;
            return (
              <div key={c.city} className={`rounded-lg border p-3 ${tone === "good" ? "border-good/50" : tone === "warn" ? "border-warn/50" : "border-line"}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="font-medium">{c.city}</h3>
                  {tone && (
                    <span className={`text-[11px] font-semibold ${tone === "good" ? "text-good" : "text-warn"}`}>
                      {tone === "good" ? "▼ faster" : "▲ slower"}
                    </span>
                  )}
                </div>
                <div className="tabular mt-1 text-2xl font-semibold">{fmtDays(c.med)}</div>
                <div className="text-xs text-muted">
                  {c.sold} sold · {c.live} live{showSp && showC24 && c.c24Med != null ? ` · Cars24 ${Math.round(c.c24Med)} days` : ""}
                </div>
                <ul className="mt-2 space-y-1 border-t border-line pt-2 text-xs">
                  {c.hubs.map((h) => (
                    <li key={h.hub} className="flex justify-between gap-2">
                      <span className="truncate text-muted" title={h.hub}>{h.hub.replace(" (simulated)", "")}</span>
                      <span className="tabular shrink-0">
                        {h.med != null ? `${Math.round(h.med)}d` : "–"} · {h.live}{h.cap ? `/${h.cap}` : ""} live
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Trend */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard
          title="Cars sold per month"
          subtitle={showC24 ? "Cars24 = listings delisted (proxy for sold)" : undefined}
          data={volData}
          layout={{ barmode: "group", bargap: 0.25, yaxis: { title: { text: "Cars" } }, showlegend: plats.length > 1 }}
          file="sales_by_month"
          csv={() => series.flatMap(({ p, pts }) => pts.map((d) => ({ platform: p, month: d.m, sold: d.n })))}
          sowhat={main.length > 1 && peak.n > 0
            ? <>Peak month is <b>{fmtMonth(peak.m)}</b> ({peak.n} cars, {fmtSignedPct(peak.n / avg - 1, 0)} vs the monthly average); quietest is <b>{fmtMonth(low.m)}</b> ({low.n}). Plan stock-in 3–4 weeks ahead of the peak.</>
            : "Pick a longer period to see the seasonal pattern."}
        />
        <ChartCard
          title="Median days to sell, by month of sale"
          data={daysData}
          layout={{ yaxis: { title: { text: "Days" }, rangemode: "tozero" }, showlegend: plats.length > 1 }}
          file="days_by_month"
          csv={() => series.flatMap(({ p, pts }) => pts.map((d) => ({ platform: p, month: d.m, median_days: d.med })))}
          sowhat={fastM && slowM
            ? <>Cars move fastest in <b>{fmtMonth(fastM.m)}</b> ({Math.round(fastM.med!)} days) and slowest in <b>{fmtMonth(slowM.m)}</b> ({Math.round(slowM.med!)} days). Price sharper going into the slow month.</>
            : "Not enough sales per month in this selection."}
        />
      </div>
      <div className="flex justify-end">
        <button type="button" className="text-xs text-gold hover:underline" onClick={() => import("../lib/csv").then((m) => m.downloadCsv(csvRows(), "overview_cars"))}>
          Download all cars in this view (CSV)
        </button>
      </div>
    </div>
  );
}

function quant(rs: Row[], q: number) {
  const v = rs.map((r) => r.days!).sort((a, b) => a - b);
  return v.length ? v[Math.min(v.length - 1, Math.floor(q * v.length))] : null;
}

export function csvRow(r: Row) {
  return {
    id: r.id, platform: r.platform, city: r.city, hub: r.hub, brand: r.brand, model: r.model, variant: r.variant,
    segment: r.segment, year: r.year, fuel: r.fuel, km: r.km, owners: r.owners, reg: r.reg, out_of_state: r.oos,
    listed: r.listed, sold_or_delisted: r.end, status: r.status, first_price: r.firstPrice, current_price: r.price,
    fair_price_model: r.fair, price_index: r.pi, days: r.days, purchase: r.purchase, refurb: r.refurb, sale_price: r.salePrice,
  };
}

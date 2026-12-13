import { useEffect, useMemo, useRef, useState } from "react";
import type { Data } from "plotly.js";
import { useApp } from "../state";
import { listedInPeriod, matchesCar, applyFilters } from "../lib/filters";
import { grossMargin } from "../lib/data";
import { groupBy, kaplanMeier, median } from "../lib/stats";
import { fmtDays, fmtINR, fmtInt, fmtKm, fmtPct } from "../lib/format";
import { ageBand, kmBand5 } from "../lib/insights";
import { C, RAMP_COMP, RAMP_OWN, SERIES } from "../lib/theme";
import { Card, ChartCard, Segmented, SmallButton } from "../components/ui";
import type { Platform, Row } from "../lib/types";
import { csvRow } from "./Overview";
import { shortLabel, useNarrow } from "../lib/useNarrow";

type Metric = "days" | "sold" | "sellthrough" | "margin";
type RowDim = "model" | "segment";
type CurveDim = "segment" | "km" | "platform";
const MIN_CELL = 3;   // fewer cars than this: cell left blank
const LOW_N = 5;      // fewer than this: value shown in brackets as low confidence

// 3 hues validated all-pairs on the dark surface; the 4th series is neutral + dashed (secondary encoding)
const LINE_COLORS = SERIES;
const LINE_DASH = ["solid", "solid", "solid", "dash"] as const;

function bandOf(km: number, width: number): { key: number; label: string } {
  if (km >= 100_000) return { key: 100_000, label: "1L+" };
  const lo = Math.floor(km / width) * width;
  return { key: lo, label: `${lo / 1000}–${(lo + width) / 1000}k` };
}

export default function Demand() {
  const { data, filters } = useApp();
  const narrow = useNarrow();
  const panelRef = useRef<HTMLDivElement>(null);
  const plat: Platform = filters.platform === "Cars24" ? "Cars24" : "Spinny";
  const [metric, setMetric] = useState<Metric>("days");
  const [dim, setDim] = useState<RowDim>("model");
  const [width, setWidth] = useState(20_000);
  const [sel, setSel] = useState<{ row: string; band: number } | null>(null);
  useEffect(() => { if (sel) panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [sel]);
  const [curveDim, setCurveDim] = useState<CurveDim>("km");
  const [picked, setPicked] = useState<Record<CurveDim, string[] | null>>({ segment: null, km: null, platform: null });

  const rows = useMemo(() => applyFilters(data.rows, filters).filter((r) => r.platform === plat), [data.rows, filters, plat]);
  const segLabel = (s: string) => data.meta.segments[s]?.label ?? s;
  const keyOf = (r: Row) => (dim === "model" ? r.model : segLabel(r.segment));
  const m: Metric = plat === "Cars24" && metric === "margin" ? "days" : metric;

  // ------------------------------------------------------------------ heatmap
  const cutoff30 = new Date(Date.parse(data.meta.snapshot_date) - 30 * 86_400_000).toISOString().slice(0, 10);
  const heat = useMemo(() => {
    const bands: { key: number; label: string }[] = [];
    for (let lo = 0; lo < 100_000; lo += width) bands.push(bandOf(lo, width));
    bands.push(bandOf(100_000, width));
    const groups = groupBy(rows, keyOf);
    let names = Array.from(groups.keys()).filter((k) => (groups.get(k)?.length ?? 0) >= (dim === "model" ? 10 : 1));
    names.sort((a, b) => groups.get(b)!.length - groups.get(a)!.length);
    names = names.slice(0, 22).reverse(); // largest at the top
    const cells: { name: string; band: number; label: string; v: number | null; n: number; text: string }[] = [];
    const z: (number | null)[][] = [];
    const text: string[][] = [];
    const custom: string[][] = [];
    for (const name of names) {
      const zr: (number | null)[] = [], tr: string[] = [], cr: string[] = [];
      for (const b of bands) {
        const rs = groups.get(name)!.filter((r) => bandOf(r.km, width).key === b.key);
        const sold = rs.filter((r) => r.sold);
        let v: number | null = null;
        let n = sold.length;
        if (m === "days") v = sold.length >= MIN_CELL ? median(sold.map((r) => r.days!)) : null;
        else if (m === "sold") { v = sold.length || null; }
        else if (m === "sellthrough") {
          // cars listed at least 30 days before the snapshot: share that sold within 30 days
          const elig = rs.filter((r) => r.listed <= cutoff30);
          n = elig.length;
          v = elig.length >= MIN_CELL ? elig.filter((r) => r.sold && r.days! <= 30).length / elig.length : null;
        }
        else {
          const g = sold.map((r) => grossMargin(r)! / r.salePrice!);
          v = g.length >= MIN_CELL ? median(g) : null;
        }
        const fmt = v == null ? "" : m === "days" ? `${Math.round(v)}` : m === "sold" ? `${v}` : `${Math.round(v * 100)}%`;
        const low = v != null && n < LOW_N && m !== "sold";
        zr.push(v); tr.push(low ? `(${fmt})` : fmt);
        cr.push(`${n} car${n === 1 ? "" : "s"}${low ? " · low sample" : ""}`);
        cells.push({ name, band: b.key, label: b.label, v, n, text: fmt });
      }
      z.push(zr); text.push(tr); custom.push(cr);
    }
    return { bands, names, z, text, custom, cells };
  }, [rows, width, dim, m, data.meta.segments, cutoff30]);

  const metricLabel = { days: "Median days to sell", sold: "Cars sold", sellthrough: "Sold within 30 days", margin: "Median gross margin" }[m];
  const ramp = plat === "Cars24" ? RAMP_COMP : RAMP_OWN;
  const heatData: Data[] = [{
    type: "heatmap",
    x: heat.bands.map((b) => b.label), y: heat.names.map((n) => (narrow ? shortLabel(n) : n)), z: heat.z, text: heat.text as never, customdata: heat.custom as never,
    texttemplate: "%{text}", textfont: { size: narrow ? 9 : 11 },   // colour left to Plotly: auto-contrast per cell
    colorscale: ramp, reversescale: m === "days", xgap: 2, ygap: 2, hoverongaps: false, showscale: !narrow,
    colorbar: { thickness: 10, outlinewidth: 0, tickfont: { color: C.muted, size: 10 },
      tickformat: m === "sellthrough" || m === "margin" ? ".0%" : "" },
    hovertemplate: `<b>%{y}</b> · %{x} km<br>${metricLabel}: %{text}<br>%{customdata}<extra></extra>`,
  } as Data];
  const valid = heat.cells.filter((c) => c.v != null && c.n >= LOW_N);
  const best = valid.reduce<typeof valid[number] | null>((a, c) => (!a || (m === "days" ? c.v! < a.v! : c.v! > a.v!) ? c : a), null);
  const worst = valid.reduce<typeof valid[number] | null>((a, c) => (!a || (m === "days" ? c.v! > a.v! : c.v! < a.v!) ? c : a), null);
  const fmtV = (v: number) => (m === "days" ? fmtDays(v) : m === "sold" ? `${v} cars` : fmtPct(v, 0));
  const selCars = sel
    ? rows.filter((r) => keyOf(r) === sel.row && bandOf(r.km, width).key === sel.band).sort((a, b) => (a.days ?? 999) - (b.days ?? 999))
    : [];

  // ------------------------------------------------------------------ survival curves
  const cohort = useMemo(
    () => data.rows.filter((r) => matchesCar(r, filters) && listedInPeriod(r, filters) &&
      (curveDim === "platform" ? filters.platform === "both" || r.platform === filters.platform : r.platform === plat)),
    [data.rows, filters, curveDim, plat],
  );
  const curveKey = (r: Row) => (curveDim === "segment" ? r.segment : curveDim === "km" ? kmBand5(r.km) : r.platform);
  const curveGroups = useMemo(() => groupBy(cohort, curveKey), [cohort, curveDim]);
  const curveOrder = curveDim === "km"
    ? ["<15k km", "15–30k km", "30–60k km", "60k–1 lakh km", ">1 lakh km"]
    : curveDim === "platform" ? ["Spinny", "Cars24"]
      : Array.from(curveGroups.keys()).sort((a, b) => curveGroups.get(b)!.length - curveGroups.get(a)!.length);
  const available = curveOrder.filter((k) => (curveGroups.get(k)?.length ?? 0) >= 10);
  const defaultPick = curveDim === "km" ? ["15–30k km", "30–60k km", "60k–1 lakh km", ">1 lakh km"] : available.slice(0, 4);
  const chosen = (picked[curveDim] ?? defaultPick).filter((k) => available.includes(k)).slice(0, 4);
  const toggle = (k: string) => {
    const cur = chosen.includes(k) ? chosen.filter((x) => x !== k) : chosen.length < 4 ? [...chosen, k] : chosen;
    setPicked({ ...picked, [curveDim]: cur });
  };
  const H = 120;
  const kmRes = chosen.map((k) => ({ k, ...kaplanMeier(curveGroups.get(k) ?? [], H) }));
  const label = (k: string) => (curveDim === "segment" ? segLabel(k) : k);
  const curveData: Data[] = kmRes.map((c, i) => ({
    type: "scatter", mode: "lines", name: `${label(c.k)} (n=${c.n})`, x: c.survival.map((_, d) => d), y: c.survival,
    line: { color: LINE_COLORS[i], width: 2, shape: "hv", dash: LINE_DASH[i] },
    hovertemplate: `${label(c.k)}<br>Day %{x}: %{y:.0%} still unsold<extra></extra>`,
  }));
  const at30 = kmRes.map((c) => ({ k: label(c.k), s: c.survival[30], med: c.median }));
  const slowest = at30.reduce<typeof at30[number] | null>((a, b) => (!a || b.s > a.s ? b : a), null);
  const fastest = at30.reduce<typeof at30[number] | null>((a, b) => (!a || b.s < a.s ? b : a), null);

  // ------------------------------------------------------------------ age x km scatter
  const sold = rows.filter((r) => r.sold);
  const scatterData: Data[] = [{
    type: "scatter", mode: "markers", x: sold.map((r) => r.km), y: sold.map((r) => r.age + (hash(r.id) - 0.5) * 0.6),
    text: sold.map((r) => `${r.year} ${r.model}<br>${fmtKm(r.km)} · ${r.city}<br>${r.days} days`) as never,
    marker: {
      size: 8, color: sold.map((r) => Math.min(r.days!, 90)), colorscale: (plat === "Cars24" ? RAMP_COMP : RAMP_OWN).slice(1).map(([, c], i, a) => [i / (a.length - 1), c]) as never, reversescale: true,
      opacity: 0.85, line: { color: C.panel, width: 1 },
      showscale: !narrow,
      colorbar: { thickness: 10, outlinewidth: 0, tickfont: { color: C.muted, size: 10 }, ticksuffix: "" },
    },
    hovertemplate: "%{text}<extra></extra>",
  } as Data];
  const zones = Array.from(groupBy(sold, (r) => `${ageBand(r.age)} · ${kmBand5(r.km)}`))
    .filter(([, rs]) => rs.length >= 8)
    .map(([k, rs]) => ({ k, med: median(rs.map((r) => r.days!))!, n: rs.length }));
  const zFast = zones.reduce<typeof zones[number] | null>((a, b) => (!a || b.med < a.med ? b : a), null);
  const zSlow = zones.reduce<typeof zones[number] | null>((a, b) => (!a || b.med > a.med ? b : a), null);

  return (
    <div className="space-y-4">
      {filters.platform === "both" && (
        <p className="text-xs text-muted">Showing Spinny owned stock. Pick <b className="text-text">Cars24</b> in the platform switch to see Cars24 (days = until delisted).</p>
      )}
      <ChartCard
        title={`Where demand is: ${dim === "model" ? "model" : "segment"} × km band`}
        subtitle={`${metricLabel}${m === "sellthrough" ? " (share of cars listed 30+ days ago)" : ""}${m === "days" ? " (darker = faster)" : ""}. Blank = fewer than ${MIN_CELL} cars; (brackets) = under ${LOW_N}, low confidence. Tap a cell to see the cars.`}
        controls={
          <>
            <Segmented<Metric> label="Metric" value={m} onChange={(v) => { setMetric(v); }}
              options={[{ value: "days", label: "Days" }, { value: "sold", label: "Sold" }, { value: "sellthrough", label: "Sold ≤30d" },
                ...(plat === "Spinny" ? [{ value: "margin" as Metric, label: "Margin" }] : [])]} />
            <Segmented<RowDim> label="Rows" value={dim} onChange={(v) => { setDim(v); setSel(null); }}
              options={[{ value: "model", label: "Model" }, { value: "segment", label: "Segment" }]} />
          </>
        }
        data={heatData}
        height={Math.max(260, heat.names.length * 26 + 70)}
        layout={{ margin: { l: 8, r: 8, t: 8, b: 40 }, xaxis: { title: { text: "km band" }, side: "bottom", type: "category", tickangle: narrow ? -45 : 0, tickfont: { size: narrow ? 10 : 12 } },
          yaxis: { type: "category", automargin: true } }}
        onClick={(e) => { const p = e.points[0]; const band = heat.bands.find((b) => b.label === p.x); const row = heat.names.find((n) => n === p.y || shortLabel(n) === p.y); if (band && row) setSel({ row, band: band.key }); }}
        file="demand_heatmap"
        csv={() => heat.cells.map((c) => ({ [dim]: c.name, km_band: c.label, metric: metricLabel, value: c.v, n: c.n }))}
        empty={heat.names.length === 0 ? "No group has enough cars for these filters. Widen the filters." : null}
        sowhat={best && worst && best !== worst ? (
          <>
            {m === "days" ? "Fastest" : "Best"}: <b>{best.name}, {best.label} km</b> ({fmtV(best.v!)}, {best.n} cars).{" "}
            {m === "days" ? "Slowest" : "Weakest"}: <b>{worst.name}, {worst.label} km</b> ({fmtV(worst.v!)}).
            {m === "days" && <> Bias procurement toward the dark cells.</>}
          </>
        ) : "Not enough cars per cell to rank. Widen the filters or use segment rows."}
        footer={
          <div className="mt-3 flex items-center gap-3">
            <label htmlFor="bandw" className="shrink-0 text-xs text-muted">Km band width</label>
            <Segmented<string> label="Km band width" value={String(width)} onChange={(v) => { setWidth(+v); setSel(null); }}
              options={[{ value: "10000", label: "10k" }, { value: "20000", label: "20k" }, { value: "25000", label: "25k" }]} />
          </div>
        }
      />

      {sel && (
        <div ref={panelRef} className="scroll-mt-32">
        <Card
          title={`${sel.row}, ${bandOf(sel.band, width).label} km: ${selCars.length} cars`}
          subtitle={`${selCars.filter((r) => r.sold).length} sold (median ${fmtDays(median(selCars.filter((r) => r.sold).map((r) => r.days!)))}), ${selCars.filter((r) => r.live).length} live`}
          right={<>
            <SmallButton onClick={() => import("../lib/csv").then((x) => x.downloadCsv(selCars.map(csvRow), "cell_cars"))}>CSV</SmallButton>
            <SmallButton onClick={() => setSel(null)}>Close</SmallButton>
          </>}
        >
          <div className="max-h-80 overflow-auto">
            <table className="tabular w-full text-left text-xs">
              <thead className="sticky top-0 bg-panel text-muted">
                <tr>{["Car", "Km", "City / hub", "Listed at", "Status", "Days"].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody>
                {selCars.map((r) => (
                  <tr key={r.id} className="border-t border-line">
                    <td className="px-2 py-1.5">{r.year} {r.model}<div className="text-dim">{r.variant} · {r.fuel}</div></td>
                    <td className="px-2 py-1.5">{fmtInt(r.km)}</td>
                    <td className="px-2 py-1.5">{r.city}<div className="text-dim">{r.hub.replace(" (simulated)", "")}</div></td>
                    <td className="px-2 py-1.5">{fmtINR(r.firstPrice)}<div className="text-dim">{(r.pi * 100 - 100).toFixed(0)}% vs fair</div></td>
                    <td className="px-2 py-1.5">{r.sold ? (plat === "Cars24" ? "delisted" : "sold") : r.status}</td>
                    <td className="px-2 py-1.5">{r.sold ? r.days : `${r.ageOnSite} so far`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard
          title="% still unsold after N days"
          subtitle={`Kaplan–Meier curves, cars listed in the period. Live cars count as still unsold. Pick up to 4.`}
          controls={
            <Segmented<CurveDim> label="Compare by" value={curveDim} onChange={setCurveDim}
              options={[{ value: "km", label: "Km band" }, { value: "segment", label: "Segment" }, { value: "platform", label: "Platform" }]} />
          }
          data={curveData}
          height={320}
          layout={{ xaxis: { title: { text: "Days since listing" }, range: [0, H] }, yaxis: { tickformat: ".0%", range: [0, 1.02] },
            legend: { orientation: "h", y: -0.25, x: 0 }, margin: { l: 48, r: 12, t: 8, b: 90 },
            shapes: [{ type: "line", x0: 30, x1: 30, y0: 0, y1: 1, line: { color: C.line, dash: "dot", width: 1 } }] }}
          file="still_unsold_curves"
          csv={() => kmRes.flatMap((c) => c.survival.map((s, d) => ({ group: label(c.k), day: d, share_unsold: +s.toFixed(4), n: c.n })))}
          empty={kmRes.length === 0 ? "Pick at least one group below (groups need 10+ cars)." : null}
          sowhat={fastest && slowest && fastest !== slowest ? (
            <>After 30 days, <b>{Math.round(slowest.s * 100)}%</b> of {slowest.k} are still unsold vs <b>{Math.round(fastest.s * 100)}%</b> of {fastest.k}.
              Half of {fastest.k} sell within {fmtDays(fastest.med)}; for {slowest.k} it takes {fmtDays(slowest.med)}.</>
          ) : "Pick two or more groups to compare."}
          footer={
            <div className="mt-3 flex flex-wrap gap-1.5">
              {available.map((k) => {
                const i = chosen.indexOf(k);
                return (
                  <button key={k} type="button" onClick={() => toggle(k)} aria-pressed={i >= 0}
                    className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${i >= 0 ? "border-text/40 text-text" : "border-line text-muted"}`}>
                    {i >= 0 && <span className="inline-block h-2 w-3 rounded-sm" style={{ background: LINE_COLORS[i], opacity: i === 3 ? 0.7 : 1 }} />}
                    {label(k)} <span className="text-dim">{curveGroups.get(k)!.length}</span>
                  </button>
                );
              })}
            </div>
          }
        />
        <ChartCard
          title="Age × km of sold cars, coloured by days to sell"
          subtitle="Each dot is a sold car. Darker = sold faster (colour capped at 90 days)."
          data={scatterData}
          height={320}
          layout={{ xaxis: { title: { text: "Km driven" }, tickformat: ",~s" }, yaxis: { title: { text: "Age (years)" }, rangemode: "tozero" } }}
          file="age_km_scatter"
          csv={() => sold.map(csvRow)}
          empty={sold.length === 0 ? "No sold cars in this selection." : null}
          sowhat={zFast && zSlow ? (
            <>Fastest zone: <b>{zFast.k}</b> (median {fmtDays(zFast.med)}, {zFast.n} cars). Slowest: <b>{zSlow.k}</b> ({fmtDays(zSlow.med)}, {zSlow.n} cars).</>
          ) : "Not enough cars per age/km zone in this selection."}
        />
      </div>
    </div>
  );
}

// stable 0..1 jitter per car so dots on the same age don't overlap
function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return (h % 1000) / 1000;
}

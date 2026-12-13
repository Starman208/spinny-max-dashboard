import { useMemo, useState } from "react";
import type { Data } from "plotly.js";
import { useApp } from "../state";
import { applyFilters } from "../lib/filters";
import { matchCars24 } from "../lib/compare";
import { groupBy, median } from "../lib/stats";
import { fmtDays, fmtINR, fmtInt, fmtSignedPct } from "../lib/format";
import { ageBand, kmBand5 } from "../lib/insights";
import { C, DIVERGING } from "../lib/theme";
import { inputFromRow, medianDays } from "../lib/models";
import { Card, ChartCard, Field, Kpi, Segmented, SmallButton } from "../components/ui";
import { downloadCsv } from "../lib/csv";
import { shortLabel, useNarrow } from "../lib/useNarrow";
import type { Row } from "../lib/types";

const MIN_PAIRS = 3;
const AGEING_DAYS = 45; // same threshold as the Overview ageing alert
const AGE_BANDS = ["0–2 yrs", "3–4 yrs", "5–6 yrs", "7–8 yrs", "9+ yrs"];
const KM_BANDS = ["<15k km", "15–30k km", "30–60k km", "60k–1 lakh km", ">1 lakh km"];

export default function Compare() {
  const { data, filters } = useApp();
  // this tab always compares both platforms: the platform switch is ignored here
  const rows = useMemo(() => applyFilters(data.rows, filters, { platform: false }), [data.rows, filters]);
  const sp = useMemo(() => rows.filter((r) => r.platform === "Spinny"), [rows]);
  const c24 = useMemo(() => rows.filter((r) => r.platform === "Cars24"), [rows]);
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted">
        This tab always compares both platforms. Cars24 data is what a competitor can see publicly:
        listed prices and how long a listing stays up. <b className="text-text">Delisted is used as a proxy for sold.</b>
      </p>
      <GapHeatmap sp={sp} c24={c24} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Speed sp={sp} c24={c24} />
        <StockGaps sp={sp} c24={c24} />
      </div>
      <Repricing sp={sp} c24={c24} />
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
function GapHeatmap({ sp, c24 }: { sp: Row[]; c24: Row[] }) {
  const narrow = useNarrow();
  const [by, setBy] = useState<"age" | "km">("age");
  const pairs = useMemo(() => matchCars24(sp, c24), [sp, c24]);
  const cols = by === "age" ? AGE_BANDS : KM_BANDS;
  const colOf = (r: Row) => (by === "age" ? ageBand(r.age) : kmBand5(r.km));
  const byModel = groupBy(pairs, (p) => p.car.model);
  const models = Array.from(byModel).filter(([, ps]) => ps.length >= 8).sort((a, b) => b[1].length - a[1].length).slice(0, 16).map(([m]) => m).reverse();
  const cells: { model: string; col: string; gap: number | null; n: number }[] = [];
  const z = models.map((m) => cols.map((c) => {
    const ps = byModel.get(m)!.filter((p) => colOf(p.car) === c);
    const g = ps.length >= MIN_PAIRS ? median(ps.map((p) => p.gap)) : null;
    cells.push({ model: m, col: c, gap: g, n: ps.length });
    return g;
  }));
  const text = models.map((m) => cols.map((c) => {
    const cell = cells.find((x) => x.model === m && x.col === c)!;
    return cell.gap == null ? "" : fmtSignedPct(cell.gap, 0);
  }));
  const custom = models.map((m) => cols.map((c) => `${cells.find((x) => x.model === m && x.col === c)!.n} matched cars`));
  const heat: Data[] = [{
    type: "heatmap", x: cols, y: models.map((m) => (narrow ? shortLabel(m) : m)), z, text: text as never, customdata: custom as never,
    texttemplate: "%{text}", textfont: { size: narrow ? 9 : 11 }, colorscale: DIVERGING, zmid: 0, zmin: -0.08, zmax: 0.08,
    xgap: 2, ygap: 2, hoverongaps: false, showscale: !narrow,
    colorbar: { thickness: 10, outlinewidth: 0, tickformat: "+.0%", tickfont: { color: C.muted, size: 10 } },
    hovertemplate: "<b>%{y}</b> · %{x}<br>Cars24 vs Spinny: %{text}<br>%{customdata}<extra></extra>",
  } as Data];
  // by band, all models: shows where Cars24 charges more / less
  const bandGap = cols.map((c) => {
    const ps = pairs.filter((p) => colOf(p.car) === c);
    return { c, g: ps.length >= 10 ? median(ps.map((p) => p.gap)) : null, n: ps.length };
  }).filter((b) => b.g != null);
  const hiB = bandGap.reduce<typeof bandGap[number] | null>((a, b) => (!a || b.g! > a.g! ? b : a), null);
  const loB = bandGap.reduce<typeof bandGap[number] | null>((a, b) => (!a || b.g! < a.g! ? b : a), null);
  return (
    <ChartCard
      title={`Cars24 price vs Spinny for comparable cars: model × ${by === "age" ? "age" : "km"} band`}
      subtitle={`Median gap over ${fmtInt(pairs.length)} Spinny cars with Cars24 comparables (same model and city, year ±1, km ±10,000; adjusted for exact year/km). Teal = Cars24 dearer, red = Cars24 cheaper. Blank = under ${MIN_PAIRS} matches.`}
      controls={<Segmented label="Columns" value={by} onChange={setBy} options={[{ value: "age", label: "Age band" }, { value: "km", label: "Km band" }]} />}
      data={heat}
      height={Math.max(260, models.length * 26 + 70)}
      layout={{ margin: { l: 8, r: 8, t: 8, b: 40 }, xaxis: { type: "category", tickangle: narrow ? -35 : 0, tickfont: { size: narrow ? 10 : 12 } }, yaxis: { type: "category" } }}
      file="price_gap_heatmap"
      csv={() => cells.map((c) => ({ model: c.model, band: c.col, cars24_vs_spinny: c.gap, matched_cars: c.n }))}
      empty={models.length === 0 ? "Too few comparable cars for these filters." : null}
      sowhat={hiB && loB && hiB !== loB ? (
        <>Cars24 charges most above Spinny on <b>{hiB.c}</b> cars ({fmtSignedPct(hiB.g, 1)}) and least on <b>{loB.c}</b> ({fmtSignedPct(loB.g, 1)}).
          {hiB.g! > 0.02 && <> Room to price {hiB.c} cars a little higher; </>}
          {loB.g! < 0 && <> On {loB.c} cars Cars24 undercuts, so price-match or compete on speed.</>}</>
      ) : "Not enough comparable cars to compare bands."}
    />
  );
}

// ------------------------------------------------------------------------------------------------
function Speed({ sp, c24 }: { sp: Row[]; c24: Row[] }) {
  const { data } = useApp();
  const segs = Object.keys(data.meta.segments);
  const stat = (rs: Row[], s: string) => {
    const d = rs.filter((r) => r.sold && r.segment === s).map((r) => r.days!);
    return d.length >= 5 ? { med: median(d)!, n: d.length } : null;
  };
  const rowsS = segs.map((s) => ({ s, label: data.meta.segments[s].label, a: stat(sp, s), b: stat(c24, s) })).filter((x) => x.a && x.b)
    .sort((x, y) => x.a!.med - y.a!.med).reverse();
  const traces: Data[] = [
    { type: "bar", orientation: "h", name: "Spinny (sold)", y: rowsS.map((x) => x.label), x: rowsS.map((x) => x.a!.med),
      marker: { color: C.own }, customdata: rowsS.map((x) => x.a!.n) as never, hovertemplate: "%{y}: %{x:.0f} days (Spinny, %{customdata} cars)<extra></extra>" },
    { type: "bar", orientation: "h", name: "Cars24 (delisted)", y: rowsS.map((x) => x.label), x: rowsS.map((x) => x.b!.med),
      marker: { color: C.comp }, customdata: rowsS.map((x) => x.b!.n) as never, hovertemplate: "%{y}: %{x:.0f} days (Cars24, %{customdata} listings)<extra></extra>" },
  ];
  const all = { a: median(sp.filter((r) => r.sold).map((r) => r.days!)), b: median(c24.filter((r) => r.sold).map((r) => r.days!)) };
  const gaps = rowsS.map((x) => ({ ...x, d: x.b!.med - x.a!.med })).sort((x, y) => y.d - x.d);
  return (
    <ChartCard
      title="Speed: median days, by segment"
      subtitle="Spinny = listing to sale. Cars24 = first seen to delisted (proxy). Segments with 5+ cars on both."
      data={traces}
      height={Math.max(260, rowsS.length * 40 + 60)}
      layout={{ barmode: "group", bargap: 0.3, bargroupgap: 0.08, xaxis: { title: { text: "Median days" } }, yaxis: { automargin: true }, margin: { l: 8, r: 12, t: 8, b: 40 } }}
      file="speed_by_segment"
      csv={() => rowsS.map((x) => ({ segment: x.label, spinny_median_days: x.a!.med, spinny_n: x.a!.n, cars24_median_days: x.b!.med, cars24_n: x.b!.n }))}
      empty={rowsS.length === 0 ? "Too few cars per segment." : null}
      sowhat={all.a != null && all.b != null ? (
        <>Overall, Spinny sells in a median <b>{fmtDays(all.a)}</b> vs Cars24's <b>{fmtDays(all.b)}</b> to delist.
          {gaps[0] && gaps[0].d > 0 && <> Biggest Spinny lead: <b>{gaps[0].label}</b> ({Math.round(gaps[0].d)} days faster).</>}
          {gaps.length > 1 && gaps[gaps.length - 1].d < 0 && <> Cars24 is faster on <b>{gaps[gaps.length - 1].label}</b>.</>}</>
      ) : "Not enough cars."}
    />
  );
}

// ------------------------------------------------------------------------------------------------
function StockGaps({ sp, c24 }: { sp: Row[]; c24: Row[] }) {
  const { data } = useApp();
  const since = new Date(Date.parse(data.meta.snapshot_date) - 90 * 86_400_000).toISOString().slice(0, 10);
  const [view, setView] = useState<"theirs" | "ours">("theirs");
  const keys = new Set([...sp, ...c24].map((r) => `${r.model}|${r.city}`));
  const list = Array.from(keys).map((k) => {
    const [model, city] = k.split("|");
    const a = sp.filter((r) => r.model === model && r.city === city);
    const b = c24.filter((r) => r.model === model && r.city === city);
    const bSold = b.filter((r) => r.sold && r.end! >= since);
    const aSold = a.filter((r) => r.sold && r.end! >= since);
    return { model, city, aLive: a.filter((r) => r.live).length, bLive: b.filter((r) => r.live).length,
      aSold90: aSold.length, bSold90: bSold.length, bDays: median(bSold.map((r) => r.days!)), aDays: median(aSold.map((r) => r.days!)) };
  });
  const theirs = list.filter((x) => x.aLive === 0 && x.bLive > 0).sort((x, y) => y.bSold90 - x.bSold90 || y.bLive - x.bLive);
  const ours = list.filter((x) => x.bLive === 0 && x.aLive > 0).sort((x, y) => y.aSold90 - x.aSold90 || y.aLive - x.aLive);
  const shown = (view === "theirs" ? theirs : ours).slice(0, 10);
  const top = theirs[0];
  return (
    <Card
      title="Stock gaps: model × city with live stock on only one platform"
      subtitle="Live at the snapshot. Demand evidence = cars sold / delisted in the last 90 days."
      right={<>
        <Segmented label="Gap type" value={view} onChange={setView}
          options={[{ value: "theirs", label: `Only Cars24 (${theirs.length})` }, { value: "ours", label: `Only Spinny (${ours.length})` }]} />
        <SmallButton onClick={() => downloadCsv((view === "theirs" ? theirs : ours) as never, `stock_gaps_${view}`)}>CSV</SmallButton>
      </>}
    >
      <div className="max-h-80 overflow-auto">
        <table className="tabular w-full text-left text-xs">
          <thead className="sticky top-0 bg-panel text-muted">
            <tr>
              <th className="px-2 py-1.5 font-medium">Model · city</th>
              <th className="px-2 py-1.5 font-medium">{view === "theirs" ? "Cars24 live" : "Spinny live"}</th>
              <th className="px-2 py-1.5 font-medium">{view === "theirs" ? "Cars24 sold 90d" : "Spinny sold 90d"}</th>
              <th className="px-2 py-1.5 font-medium">Median days</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((x) => (
              <tr key={x.model + x.city} className="border-t border-line">
                <td className="px-2 py-1.5">{x.model}<div className="text-dim">{x.city}</div></td>
                <td className="px-2 py-1.5">{view === "theirs" ? x.bLive : x.aLive}</td>
                <td className="px-2 py-1.5">{view === "theirs" ? x.bSold90 : x.aSold90}</td>
                <td className="px-2 py-1.5">{fmtDays(view === "theirs" ? x.bDays : x.aDays)}</td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={4} className="px-2 py-4 text-center text-muted">No gaps for these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="mt-3 border-l-2 border-gold pl-3 text-[13px] leading-snug">
        <span className="mr-1 font-semibold text-gold">So what:</span>
        {top ? <>Biggest gap to fill: <b>{top.model} in {top.city}</b>. Cars24 has {top.bLive} live and moved {top.bSold90} in 90 days
          {top.bDays != null && <> (median {fmtDays(top.bDays)})</>}; Spinny has none. A procurement target.</> : "No model–city combination where only Cars24 has stock."}
        {ours.length > 0 && <> Spinny has {ours.length} combinations to itself: hold price there.</>}
      </p>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------
function Repricing({ sp, c24 }: { sp: Row[]; c24: Row[] }) {
  const { data, settings } = useApp();
  const { meta, models: M } = data;
  const [within, setWithin] = useState(3);
  const [minCutInr, setMinCutInr] = useState(25_000);
  const [minCutPct, setMinCutPct] = useState(1);
  const saleRatio = ((M.empirical.sale_to_last_listed as { mean: number }) ?? { mean: 0.985 }).mean;
  const live = sp.filter((r) => r.live);
  const comps = useMemo(() => matchCars24(live, c24), [live, c24]);
  const res = comps.map((p) => {
    const cap = p.cars24Median * (1 + within / 100);
    const r = p.car;
    const target = Math.round(cap / 1000) * 1000;
    const cut = r.price > cap ? r.price - target : 0;
    const wanted = cut > 0;
    // ignore small cuts: below ₹minCutInr OR below minCutPct % of the current price
    const tooSmall = wanted && (cut < minCutInr || cut / r.price < minCutPct / 100);
    const change = wanted && !tooSmall;
    const newPrice = change ? target : r.price;
    const now = medianDays(M, inputFromRow(r, meta, { priceIndex: r.price / r.fair, date: meta.snapshot_date }));
    const then = medianDays(M, inputFromRow(r, meta, { priceIndex: newPrice / r.fair, date: meta.snapshot_date }));
    const dailyHold = r.purchase! * settings.holdPctPerDay + settings.holdFixedPerDay;
    return { r, c24Med: p.cars24Median, n: p.n, change, tooSmall, newPrice, now, then, saved: now - then, holdSaved: (now - then) * dailyHold };
  });
  // oldest listings first: "cut ageing cars first"
  const changed = res.filter((x) => x.change).sort((a, b) => b.r.ageOnSite - a.r.ageOnSite || (b.r.price - b.newPrice) - (a.r.price - a.newPrice));
  const skipped = res.filter((x) => x.tooSmall).length;
  const ageingChanged = changed.filter((x) => x.r.ageOnSite > AGEING_DAYS).length;
  const revenue = changed.reduce((s, x) => s + (x.newPrice - x.r.price) * saleRatio, 0);
  const daysSaved = changed.reduce((s, x) => s + x.saved, 0);
  const holdSaved = changed.reduce((s, x) => s + x.holdSaved, 0);
  const tolTxt = `${within > 0 ? "+" : within < 0 ? "−" : ""}${Math.abs(within)}%`;
  const tolPhrase = within > 0 ? `${within}% above Cars24` : within < 0 ? `${Math.abs(within)}% below Cars24 (undercut)` : "level with Cars24";
  return (
    <Card title="Repricing against Cars24" subtitle={`Live Spinny cars with Cars24 comparables (${comps.length} of ${live.length}). Expected days = median days from listing, from the days-to-sell model. Days listed = days since listing at the ${meta.snapshot_date} snapshot (same measure as the ageing alerts on Overview and Hub logistics).`}
      right={<SmallButton onClick={() => downloadCsv(changed.map((x) => ({ id: x.r.id, car: `${x.r.year} ${x.r.model}`, city: x.r.city, km: x.r.km, days_listed: x.r.ageOnSite, price_now: x.r.price,
        cars24_comparable: Math.round(x.c24Med), new_price: x.newPrice, cut: x.r.price - x.newPrice, expected_days_now: +x.now.toFixed(0), expected_days_new: +x.then.toFixed(0) })), "repricing")}>CSV</SmallButton>}>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div>
          <Field label="Tolerance: max % above Cars24 before we cut" hint={tolTxt}>
            <input type="range" className="single" min={-5} max={10} step={0.5} value={within} onChange={(e) => setWithin(+e.target.value)} aria-label="Tolerance: max % above Cars24 before we cut" />
          </Field>
          <p className="mt-1 text-[11px] leading-snug text-muted">
            A car priced more than this above its Cars24 comparables is cut to exactly this level; below 0% means deliberately undercutting Cars24.
          </p>
        </div>
        <Field label="Ignore cuts under (₹)" hint={minCutInr ? fmtINR(minCutInr) : "off"}>
          <input type="range" className="single" min={0} max={100_000} step={5_000} value={minCutInr} onChange={(e) => setMinCutInr(+e.target.value)} aria-label="Ignore cuts under rupees" />
        </Field>
        <Field label="Ignore cuts under (% of price)" hint={minCutPct ? `${minCutPct}%` : "off"}>
          <input type="range" className="single" min={0} max={5} step={0.5} value={minCutPct} onChange={(e) => setMinCutPct(+e.target.value)} aria-label="Ignore cuts under percent of price" />
        </Field>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Listings to change" value={fmtInt(changed.length)} sub={`of ${comps.length} with comparables${skipped ? ` · ${skipped} small cut${skipped === 1 ? "" : "s"} ignored` : ""}`} />
        <Kpi label="Revenue impact" value={fmtINR(revenue)} tone={revenue < 0 ? "warn" : undefined} sub="at expected sale prices" />
        <Kpi label="Days saved (total)" value={fmtInt(daysSaved)} tone={daysSaved > 0 ? "good" : undefined} sub={changed.length ? `${Math.round(daysSaved / changed.length)} per car` : "–"} />
        <Kpi label="Holding cost saved" value={fmtINR(holdSaved)} sub="at current holding-cost settings" />
      </div>
      {changed.length > 0 && (
        <div className="mt-3 max-h-64 overflow-auto">
          <table className="tabular w-full min-w-[620px] text-left text-xs">
            <thead className="sticky top-0 bg-panel text-muted">
              <tr>{["Car", "Days listed ↓", "Price now", "Cars24 comparable", "New price", "Expected days"].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>
              {changed.map((x) => (
                <tr key={x.r.id} className="border-t border-line">
                  <td className="px-2 py-1.5">{x.r.year} {x.r.model}<div className="text-dim">{x.r.city} · {fmtInt(x.r.km)} km</div></td>
                  <td className="px-2 py-1.5">
                    <span className={x.r.ageOnSite > AGEING_DAYS ? "font-semibold text-bad" : undefined}>{fmtInt(x.r.ageOnSite)}</span>
                    {x.r.ageOnSite > AGEING_DAYS && <div className="text-dim">ageing</div>}
                  </td>
                  <td className="px-2 py-1.5">{fmtINR(x.r.price, 2)}</td>
                  <td className="px-2 py-1.5">{fmtINR(x.c24Med, 2)}<div className="text-dim">{x.n} listing{x.n === 1 ? "" : "s"}</div></td>
                  <td className="px-2 py-1.5">{fmtINR(x.newPrice, 2)}<div className="text-bad">−{fmtINR(x.r.price - x.newPrice)}</div></td>
                  <td className="px-2 py-1.5">{Math.round(x.now)} → {Math.round(x.then)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 border-l-2 border-gold pl-3 text-[13px] leading-snug">
        <span className="mr-1 font-semibold text-gold">So what:</span>
        {changed.length
          ? <>Pricing at most {tolPhrase} changes {changed.length} listing{changed.length === 1 ? "" : "s"}, gives up {fmtINR(-revenue)} of revenue
              and saves about {fmtInt(daysSaved)} car-days on sale ({fmtINR(holdSaved)} of holding cost).
              {" "}{holdSaved > -revenue ? "The holding-cost saving covers the price given up." : "The price given up is larger than the holding cost saved, so cut selectively, ageing cars first (top of the table)."}
              {ageingChanged > 0 && <> {ageingChanged} of these {ageingChanged === 1 ? "has" : "have"} been listed over {AGEING_DAYS} days.</>}</>
          : <>At {tolTxt}, no live listing needs a cut{skipped ? ` big enough to act on (${skipped} small cut${skipped === 1 ? "" : "s"} ignored)` : " versus its Cars24 comparables"}. Lower the tolerance to see which cars are closest.</>}
      </p>
    </Card>
  );
}

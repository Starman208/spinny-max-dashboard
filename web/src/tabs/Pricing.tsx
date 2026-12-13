import { useMemo, useState } from "react";
import type { Data } from "plotly.js";
import { useApp } from "../state";
import { applyFilters } from "../lib/filters";
import { groupBy, median } from "../lib/stats";
import { ols } from "../lib/ols";
import { fmtDays, fmtINR, fmtInt, fmtKm, fmtPct, fmtSignedPct } from "../lib/format";
import { C, SERIES } from "../lib/theme";
import { fairPrice, inputFromRow, medianDays, priceTag, probSoldBy, TAG_TONE, type CarInput } from "../lib/models";
import { Card, ChartCard, ChipPicker, Field, Select, SmallButton } from "../components/ui";
import { downloadCsv } from "../lib/csv";
import { useNarrow } from "../lib/useNarrow";
import Plot from "../components/Plot";

const MIN_MODEL = 15;
const lakh = (n: number) => n / 1e5;

export default function Pricing() {
  return (
    <div className="space-y-4">
      <Calculator />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <PriceVsKm />
        <BrandDepreciation />
      </div>
      <Mispriced />
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
// Price vs km per model, fitted at the model's median age
// ------------------------------------------------------------------------------------------------
function PriceVsKm() {
  const { data, filters } = useApp();
  const rows = useMemo(() => applyFilters(data.rows, filters), [data.rows, filters]);
  const byModel = useMemo(() => groupBy(rows, (r) => r.model), [rows]);
  const options = Array.from(byModel).filter(([, rs]) => rs.length >= MIN_MODEL)
    .sort((a, b) => b[1].length - a[1].length).map(([m, rs]) => ({ value: m, label: m, n: rs.length }));
  const [picked, setPicked] = useState<string[] | null>(null);
  const chosen = (picked ?? options.slice(0, 3).map((o) => o.value)).filter((m) => byModel.has(m) && byModel.get(m)!.length >= MIN_MODEL);

  const fits = chosen.map((model) => {
    const rs = byModel.get(model)!;
    const over = rs.filter((r) => r.km > 100_000).length;
    const useCliff = over >= 5 && over <= rs.length - 5;
    const X = rs.map((r) => [r.km / 1e4, r.age, ...(useCliff ? [r.km > 100_000 ? 1 : 0] : [])]);
    const b = ols(X, rs.map((r) => Math.log(r.firstPrice)));
    const medAge = median(rs.map((r) => r.age))!;
    const medKm = median(rs.map((r) => r.km))!;
    const at = (km: number) => (b ? Math.exp(b[0] + b[1] * (km / 1e4) + b[2] * medAge + (useCliff ? b[3] * (km > 100_000 ? 1 : 0) : 0)) : NaN);
    const loss10k = b ? at(medKm) * (1 - Math.exp(b[1])) : NaN;
    const cliff = useCliff && b ? Math.exp(b[3]) - 1 : null;
    const maxKm = Math.max(...rs.map((r) => r.km));
    return { model, rs, at, loss10k, cliff, medAge, maxKm };
  });

  const traces: Data[] = fits.flatMap((f, i) => {
    const grid: number[] = [];
    for (let k = 0; k <= f.maxKm; k += 2000) grid.push(k);
    return [
      { type: "scatter", mode: "markers", name: f.model, legendgroup: f.model, x: f.rs.map((r) => r.km), y: f.rs.map((r) => lakh(r.firstPrice)),
        marker: { size: 8, color: SERIES[i], opacity: 0.55, line: { color: C.panel, width: 1 } },
        text: f.rs.map((r) => `${r.year} ${r.model} · ${r.platform}<br>${fmtKm(r.km)} · ${r.city}<br>₹${lakh(r.firstPrice).toFixed(1)} L`) as never,
        hovertemplate: "%{text}<extra></extra>" },
      { type: "scatter", mode: "lines", name: `${f.model} fit (age ${f.medAge})`, legendgroup: f.model, showlegend: false,
        x: grid, y: grid.map((k) => lakh(f.at(k))), line: { color: SERIES[i], width: 2.5 },
        hovertemplate: `${f.model} at ${f.medAge} yrs: ₹%{y:.1f} L at %{x:,} km<extra></extra>` },
    ] as Data[];
  });
  const withLoss = fits.filter((f) => isFinite(f.loss10k));
  const cliffy = fits.filter((f) => f.cliff != null && f.cliff < 0).sort((a, b) => a.cliff! - b.cliff!)[0];

  return (
    <ChartCard
      title="Price vs km, by model"
      subtitle="Listed prices. Lines = fitted price at each model's median age, so the slope is the km effect alone. Pick up to 3 models."
      data={traces}
      height={340}
      layout={{ xaxis: { title: { text: "Km driven" }, tickformat: ",~s" }, yaxis: { title: { text: "Listed price (₹ lakh)" } } }}
      file="price_vs_km"
      csv={() => fits.flatMap((f) => f.rs.map((r) => ({ model: f.model, platform: r.platform, year: r.year, age: r.age, km: r.km, listed_price: r.firstPrice })))}
      empty={fits.length === 0 ? `Pick a model (models need ${MIN_MODEL}+ cars in the current filters).` : null}
      sowhat={withLoss.length ? (
        <>
          {withLoss.map((f, i) => (
            <span key={f.model}>{i > 0 && "; "}<b>{f.model}</b> loses <b>₹{lakh(f.loss10k).toFixed(2)} lakh per 10,000 km</b></span>
          ))} at the same age.
          {cliffy && <> Past 1 lakh km, {cliffy.model} drops a further <b>{fmtPct(-cliffy.cliff!, 0)}</b>.</>}
        </>
      ) : "Pick a model."}
      footer={<div className="mt-3"><ChipPicker options={options} chosen={chosen} onChange={setPicked} max={3} colors={SERIES} /></div>}
    />
  );
}

// ------------------------------------------------------------------------------------------------
// Value retained vs age, by brand
// ------------------------------------------------------------------------------------------------
function BrandDepreciation() {
  const { data, filters } = useApp();
  const rows = useMemo(() => applyFilters(data.rows, { ...filters, brands: [] }), [data.rows, filters]);
  const brands = useMemo(() => {
    return Array.from(groupBy(rows, (r) => r.brand)).map(([brand, rs]) => {
      const pts = rs.map((r) => ({ age: r.age, ret: r.firstPrice / (data.meta.models[r.model].new_price_lakh * 1e5) })).filter((p) => p.ret > 0);
      const b = ols(pts.map((p) => [p.age]), pts.map((p) => Math.log(p.ret)));
      const curve = Array.from(groupBy(pts, (p) => p.age)).filter(([, ps]) => ps.length >= 4)
        .map(([age, ps]) => ({ age, med: median(ps.map((p) => p.ret))!, n: ps.length })).sort((a, b) => a.age - b.age);
      return { brand, n: rs.length, keep: b ? Math.exp(b[1]) : NaN, curve };
    }).filter((b) => b.n >= 20 && isFinite(b.keep)).sort((a, b) => a.keep - b.keep);
  }, [rows, data.meta.models]);
  const [picked, setPicked] = useState<string[] | null>(null);
  const defaults = brands.length
    ? Array.from(new Set([brands[0].brand, brands[brands.length - 1].brand, [...brands].sort((a, b) => b.n - a.n)[0].brand]))
    : [];
  const chosen = (picked ?? defaults).filter((b) => brands.some((x) => x.brand === b));
  const traces: Data[] = [
    ...brands.filter((b) => !chosen.includes(b.brand)).map((b) => ({
      type: "scatter", mode: "lines", name: b.brand, showlegend: false, x: b.curve.map((p) => p.age), y: b.curve.map((p) => p.med),
      line: { color: "#c9d1dc", width: 1 }, hovertemplate: `${b.brand}, %{x} yrs: %{y:.0%} of new price<extra></extra>`,
    } as Data)),
    ...chosen.map((name, i) => {
      const b = brands.find((x) => x.brand === name)!;
      return {
        type: "scatter", mode: "lines+markers", name: `${b.brand} · keeps ${fmtPct(b.keep, 0)}/yr`, x: b.curve.map((p) => p.age), y: b.curve.map((p) => p.med),
        line: { color: SERIES[i], width: 2.5 }, marker: { size: 8, color: SERIES[i], line: { color: C.panel, width: 2 } },
        customdata: b.curve.map((p) => p.n) as never,
        hovertemplate: `${b.brand}, %{x} yrs: %{y:.0%} of new price (%{customdata} cars)<extra></extra>`,
      } as Data;
    }),
  ];
  const worst = brands[0];
  const best = brands[brands.length - 1];
  return (
    <ChartCard
      title="Value kept vs age, by brand"
      subtitle="Median listed price ÷ today's new ex-showroom price (approximate). Grey = other brands. Ignores the brand filter."
      data={traces}
      height={340}
      layout={{ xaxis: { title: { text: "Age (years)" }, dtick: 1 }, yaxis: { title: { text: "Share of new price" }, tickformat: ".0%" },
        legend: { orientation: "h", y: -0.22, x: 0 }, margin: { l: 56, r: 12, t: 8, b: 80 } }}
      file="brand_depreciation"
      csv={() => brands.flatMap((b) => b.curve.map((p) => ({ brand: b.brand, age: p.age, median_share_of_new: +p.med.toFixed(4), n: p.n, keeps_per_year: +b.keep.toFixed(4) })))}
      sowhat={worst && best ? (
        <><b>{worst.brand}</b> falls fastest (keeps {fmtPct(worst.keep, 0)} of its value each year); <b>{best.brand}</b> holds best ({fmtPct(best.keep, 0)}/yr).
          Buy fast-falling brands young and sell them quickly; slow-falling brands tolerate longer holding.</>
      ) : "Not enough cars per brand."}
      footer={<div className="mt-3"><ChipPicker options={[...brands].reverse().map((b) => ({ value: b.brand, label: `${b.brand} ${fmtPct(b.keep, 0)}` }))}
        chosen={chosen} onChange={setPicked} max={3} colors={SERIES} /></div>}
    />
  );
}

// ------------------------------------------------------------------------------------------------
// Fair-price calculator
// ------------------------------------------------------------------------------------------------
function Calculator() {
  const { data } = useApp();
  const { meta, models: M } = data;
  const narrow = useNarrow();
  const snapYear = +meta.snapshot_date.slice(0, 4);
  const modelNames = Object.keys(meta.models).sort();
  const [model, setModel] = useState("X1");
  const info = meta.models[model];
  const years = useMemo(() => {
    const ys = data.rows.filter((r) => r.model === model).map((r) => r.year);
    const lo = ys.length ? Math.min(...ys) : snapYear - 8;
    return Array.from({ length: snapYear - lo }, (_, i) => snapYear - 1 - i);
  }, [data.rows, model, snapYear]);
  const [year, setYear] = useState(snapYear - 4);
  const [km, setKm] = useState(45_000);
  const [owners, setOwners] = useState(1);
  const [fuel, setFuel] = useState(info.fuels[0]);
  const [city, setCity] = useState("Delhi NCR");
  const [reg, setReg] = useState("home");
  const [month, setMonth] = useState(+meta.snapshot_date.slice(5, 7));
  const [adj, setAdj] = useState(0);

  const y = years.includes(year) ? year : years[Math.min(3, years.length - 1)];
  const f = info.fuels.includes(fuel) ? fuel : info.fuels[0];
  const homeStates = meta.cities[city].home_states;
  const regState = reg === "home" ? homeStates[0] : reg;
  const oos = !homeStates.includes(regState);
  const input: CarInput = {
    model, brand: info.brand, segment: info.segment, city, fuel: f, age_years: snapYear - y, km_driven: km, owners,
    out_of_state: oos, month, sale_month: month === 12 ? 12 : month, price_index: 1 + adj / 100,
  };
  const fair = fairPrice(M, input);
  const err = M.fair_price.metrics.p90_abs_pct_error_listed_holdout ?? 0.05;
  const price = fair * (1 + adj / 100);
  const days = medianDays(M, input);
  const p30 = probSoldBy(M, input, 30);
  const tag = priceTag(1 + adj / 100);
  const similar = data.rows.filter((r) => r.platform === "Cars24" && r.sold && r.model === model && Math.abs(r.year - y) <= 1 && Math.abs(r.km - km) <= 15_000);
  const simMed = median(similar.map((r) => r.salePrice!));
  const curveX: number[] = [];
  for (let a = -10; a <= 15; a += 0.5) curveX.push(a);
  const curve: Data[] = [
    { type: "scatter", mode: "lines", x: curveX.map((a) => lakh(fair * (1 + a / 100))), y: curveX.map((a) => medianDays(M, { ...input, price_index: 1 + a / 100 })),
      line: { color: C.c24, width: 2 }, hovertemplate: "₹%{x:.1f} L → %{y:.0f} days<extra></extra>", name: "Expected days" },
    { type: "scatter", mode: "markers", x: [lakh(price)], y: [days], marker: { size: 12, color: C.gold, line: { color: C.ink, width: 2 } },
      hovertemplate: "Your price: ₹%{x:.1f} L → %{y:.0f} days<extra></extra>", name: "Your price" },
  ];
  const states = Array.from(new Set([...homeStates, ...Object.keys(meta.rto_codes ?? {})])).filter((s) => !homeStates.includes(s));

  return (
    <Card title="Fair-price calculator" subtitle="Fair price from the regression model; days from the survival model at the listing price you choose.">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Model">
            <Select label="Model" value={model} onChange={(v) => { setModel(v); setFuel(meta.models[v].fuels[0]); }}
              options={modelNames.map((m) => ({ value: m, label: `${meta.models[m].brand.replace("Mercedes-Benz", "Mercedes")} ${m}` }))} />
          </Field>
          <Field label="Variant">
            <Select label="Variant" value={info.variants[0] ?? "—"} onChange={() => {}}
              options={(info.variants.length ? info.variants : ["—"]).map((v) => ({ value: v, label: v }))} />
          </Field>
          <Field label="Model year"><Select label="Model year" value={y} onChange={setYear} options={years.map((v) => ({ value: v, label: String(v) }))} /></Field>
          <Field label="Fuel"><Select label="Fuel" value={f} onChange={setFuel} options={info.fuels.map((v) => ({ value: v, label: v }))} /></Field>
          <Field label="Owners"><Select label="Owners" value={owners} onChange={setOwners} options={[1, 2, 3].map((v) => ({ value: v, label: v === 3 ? "3rd or later" : v === 2 ? "2nd" : "1st" }))} /></Field>
          <Field label="City"><Select label="City" value={city} onChange={setCity} options={Object.keys(meta.cities).map((c) => ({ value: c, label: c }))} /></Field>
          <Field label="Registration">
            <Select label="Registration state" value={reg} onChange={setReg}
              options={[{ value: "home", label: `Local (${homeStates.join("/")})` }, ...states.map((s) => ({ value: s, label: `${s} (out of state)` }))]} />
          </Field>
          <Field label="Listing month">
            <Select label="Listing month" value={month} onChange={setMonth}
              options={["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].map((m, i) => ({ value: i + 1, label: m }))} />
          </Field>
          <div className="col-span-2">
            <Field label="Km driven" hint={fmtKm(km)}>
              <input type="range" className="single" min={0} max={200_000} step={1000} value={km} onChange={(e) => setKm(+e.target.value)} aria-label="Km driven" />
            </Field>
          </div>
          <p className="col-span-2 text-[11px] text-dim">Variant is shown for reference; the model prices at model level. Age is counted from {snapYear}.</p>
        </div>

        <div>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-line bg-panel2 p-3">
              <div className="text-[11px] uppercase tracking-wide text-muted">Fair listing price</div>
              <div className="tabular mt-1 text-2xl font-semibold text-gold">{fmtINR(fair, 2)}</div>
              <div className="text-xs text-muted">Range {fmtINR(fair * (1 - err), 1)} – {fmtINR(fair * (1 + err), 1)}</div>
            </div>
            <div className="rounded-xl border border-line bg-panel2 p-3">
              <div className="text-[11px] uppercase tracking-wide text-muted">At your price</div>
              <div className="tabular mt-1 text-2xl font-semibold">{fmtDays(days)}</div>
              <div className="text-xs text-muted">{fmtPct(p30, 0)} chance of selling within 30 days</div>
            </div>
          </div>
          <div className="mt-3">
            <Field label="Listing price vs fair" hint={<>{fmtINR(price, 2)} · {fmtSignedPct(adj / 100)} <span className={`ml-1 rounded border px-1.5 py-0.5 text-[11px] font-semibold ${TAG_TONE[tag]}`}>{tag} price</span></>}>
              <input type="range" className="single" min={-10} max={15} step={0.5} value={adj} onChange={(e) => setAdj(+e.target.value)} aria-label="Listing price versus fair price" />
            </Field>
          </div>
          <div className="mt-2">
            <PlotInline data={curve} height={narrow ? 200 : 220} />
          </div>
          <p className="mt-1 text-xs text-muted">
            {similar.length >= 3
              ? <>Check: {similar.length} similar {model}s (±1 year, ±15k km) sold at a median of <b className="text-text">{fmtINR(simMed, 1)}</b>.</>
              : <>Fewer than 3 similar {model}s sold, so lean on the model range.</>}
          </p>
        </div>
      </div>
    </Card>
  );
}

function PlotInline({ data, height }: { data: Data[]; height: number }) {
  return (
    <Plot data={data} height={height} ariaLabel="Expected days to sell vs listing price"
      layout={{ showlegend: false, margin: { l: 44, r: 8, t: 6, b: 36 }, xaxis: { title: { text: "Listing price (₹ lakh)" } }, yaxis: { title: { text: "Days" }, rangemode: "tozero" } }} />
  );
}

// ------------------------------------------------------------------------------------------------
// Mispriced live stock
// ------------------------------------------------------------------------------------------------
function Mispriced() {
  const { data, filters } = useApp();
  const { meta, models: M } = data;
  const snap = meta.snapshot_date;
  const [hi, setHi] = useState(1.06);
  const [lo, setLo] = useState(0.96);
  const live = useMemo(() => applyFilters(data.rows, { ...filters, platform: "Cars24" }).filter((r) => r.platform === "Cars24" && r.live), [data.rows, filters]);
  const items = live.map((r) => {
    const pi = r.price / r.fair;
    const over = pi > hi;
    const under = pi < lo;
    const target = over ? 1.0 : 0.98;
    const now = medianDays(M, inputFromRow(r, meta, { priceIndex: pi }));
    const then = medianDays(M, inputFromRow(r, meta, { priceIndex: target }));
    return { r, pi, over, under, suggested: Math.round((r.fair * target) / 1000) * 1000, now, then };
  }).filter((x) => x.over || x.under).sort((a, b) => Math.abs(b.pi - 1) - Math.abs(a.pi - 1));
  const overN = items.filter((x) => x.over);
  const underN = items.filter((x) => x.under);
  const leftOnTable = underN.reduce((s, x) => s + (x.suggested - x.r.price), 0);
  const csvRows = () => items.map((x) => ({ id: x.r.id, car: `${x.r.year} ${x.r.model} ${x.r.variant}`, hub: x.r.hub, km: x.r.km, days_listed: x.r.ageOnSite,
    current_price: x.r.price, fair_price: x.r.fair, price_index: +x.pi.toFixed(3), suggested_price: x.suggested, expected_days_now: +x.now.toFixed(0), expected_days_suggested: +x.then.toFixed(0) }));
  return (
    <Card
      title={`Mispriced live stock: ${items.length} of ${live.length} live cars`}
      subtitle={<>Current price vs model fair price. Over {fmtSignedPct(hi - 1, 0)} → suggest fair price; under {fmtSignedPct(lo - 1, 0)} → suggest 2% below fair.</>}
      right={<SmallButton onClick={() => downloadCsv(csvRows(), "mispriced_live_stock")}>CSV</SmallButton>}
    >
      <div className="mb-3 grid gap-3 sm:grid-cols-2">
        <Field label="Flag as overpriced above" hint={fmtSignedPct(hi - 1, 0)}>
          <input type="range" className="single" min={1.02} max={1.12} step={0.01} value={hi} onChange={(e) => setHi(+e.target.value)} aria-label="Overpriced threshold" />
        </Field>
        <Field label="Flag as underpriced below" hint={fmtSignedPct(lo - 1, 0)}>
          <input type="range" className="single" min={0.9} max={0.99} step={0.01} value={lo} onChange={(e) => setLo(+e.target.value)} aria-label="Underpriced threshold" />
        </Field>
      </div>
      <div className="max-h-96 overflow-auto">
        <table className="tabular w-full min-w-[640px] text-left text-xs">
          <thead className="sticky top-0 bg-panel text-muted">
            <tr>{["Car", "Hub", "Listed", "Price now", "vs fair", "Suggest", "Expected days"].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {items.map((x) => (
              <tr key={x.r.id} className="border-t border-line">
                <td className="px-2 py-1.5">{x.r.year} {x.r.model}<div className="text-dim">{fmtInt(x.r.km)} km · {x.r.fuel}</div></td>
                <td className="px-2 py-1.5">{x.r.hub.split(",")[0].replace(" (simulated)", "")}</td>
                <td className="px-2 py-1.5">{x.r.ageOnSite} days</td>
                <td className="px-2 py-1.5">{fmtINR(x.r.price, 2)}</td>
                <td className={`px-2 py-1.5 font-semibold ${x.over ? "text-bad" : "text-good"}`}>{fmtSignedPct(x.pi - 1)} <span className="font-normal text-dim">{x.over ? "high" : "low"}</span></td>
                <td className="px-2 py-1.5">{fmtINR(x.suggested, 2)}<div className="text-dim">{x.over ? "cut" : "raise"} {fmtINR(Math.abs(x.suggested - x.r.price))}</div></td>
                <td className="px-2 py-1.5">{Math.round(x.now)} → {Math.round(x.then)}</td>
              </tr>
            ))}
            {items.length === 0 && <tr><td colSpan={7} className="px-2 py-4 text-center text-muted">No live car is outside the thresholds.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="mt-3 border-l-2 border-gold pl-3 text-[13px] leading-snug">
        <span className="mr-1 font-semibold text-gold">So what:</span>
        {overN.length} overpriced car{overN.length === 1 ? "" : "s"}: moving them to fair price cuts expected time on sale from a median of{" "}
        {fmtDays(median(overN.map((x) => x.now)))} to {fmtDays(median(overN.map((x) => x.then)))}.{" "}
        {underN.length > 0 && <>{underN.length} underpriced car{underN.length === 1 ? "" : "s"} leave about <b>{fmtINR(leftOnTable)}</b> on the table.</>}
        {" "}Snapshot {snap}.
      </p>
    </Card>
  );
}

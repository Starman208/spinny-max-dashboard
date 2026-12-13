import { useMemo, useState } from "react";
import type { Data } from "plotly.js";
import { useApp } from "../state";
import { candidates, chooseMix, MARKET_SHOCK, monteCarlo, ratiosFrom, RISK, type ProcInputs, type Risk } from "../lib/sim";
import { fmtDays, fmtINR, fmtInt, fmtKmShort, fmtPct } from "../lib/format";
import { C } from "../lib/theme";
import { Card, ChartCard, Field, Kpi, Segmented, Select, SmallButton } from "../components/ui";
import { DualRange } from "../components/FilterBar";
import { downloadCsv } from "../lib/csv";

interface Saved { name: string; inp: ProcInputs; cars: number; capital: number; p10: number; p50: number; p90: number; loss: number; days: number; profiles: number }

function Chips({ options, value, onChange, label }: { options: { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      <button type="button" onClick={() => onChange([])} className={`rounded-full border px-2.5 py-1 text-xs ${value.length === 0 ? "border-gold bg-gold/15 text-gold" : "border-line text-muted"}`}>All</button>
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <button key={o.value} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
            className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-gold bg-gold/15 text-gold" : "border-line text-muted hover:text-text"}`}>{o.label}</button>
        );
      })}
    </div>
  );
}

export default function Procurement() {
  const { data, settings, setSettings } = useApp();
  const { meta, models } = data;
  const R = useMemo(() => ratiosFrom(models, data.rows, meta), [models, data.rows, meta]);
  const [inp, setInpState] = useState<Omit<ProcInputs, "pctPerDay" | "fixedPerDay">>({
    budgetCr: 5, city: "Delhi NCR", hub: meta.cities["Delhi NCR"].hubs[0].name, brands: [], segments: [],
    km: [10_000, 100_000], age: [2, 8], targetGm: 0.07, maxDays: 45, risk: "balanced",
  });
  const full: ProcInputs = { ...inp, pctPerDay: settings.holdPctPerDay, fixedPerDay: settings.holdFixedPerDay };
  const set = <K extends keyof typeof inp>(k: K, v: (typeof inp)[K]) => setInpState({ ...inp, [k]: v });
  const [saved, setSaved] = useState<Saved[]>([]);

  const cands = useMemo(() => candidates(full, meta, models, data.rows, R), [JSON.stringify(full), meta, models, data.rows, R]);
  const picks = useMemo(() => chooseMix(cands, full), [cands, JSON.stringify(full)]);
  const mc = useMemo(() => monteCarlo(picks, full, models, R), [picks, JSON.stringify(full), models, R]);
  const nCars = picks.reduce((s, p) => s + p.count, 0);
  const capital = picks.reduce((s, p) => s + p.count * (p.c.purchase + p.c.refurb), 0);
  const expNet = picks.reduce((s, p) => s + p.count * p.c.net, 0);
  const hubInfo = meta.cities[inp.city].hubs.find((h) => h.name === inp.hub) ?? meta.cities[inp.city].hubs[0];
  const liveAtHub = data.rows.filter((r) => r.platform === "Cars24" && r.live && r.hub === hubInfo.name).length;
  const free = Math.max(0, hubInfo.capacity - liveAtHub);
  const segOpts = Object.entries(meta.segments).map(([k, v]) => ({ value: k, label: v.label }));
  const brandOpts = Object.keys(meta.brands).map((b) => ({ value: b, label: b.replace("Mercedes-Benz", "Mercedes") }));

  // ---- charts
  const hist: Data[] = [{
    type: "histogram", x: mc.profits.map((p) => p / 1e5), nbinsx: 40, marker: { color: C.c24, line: { color: C.panel, width: 1 } },
    hovertemplate: "Net profit ₹%{x} L: %{y} runs<extra></extra>",
  } as Data];
  const shapes = [mc.p10, mc.p50, mc.p90].map((v, i) => ({
    type: "line" as const, x0: v / 1e5, x1: v / 1e5, y0: 0, y1: 1, yref: "paper" as const,
    line: { color: i === 1 ? C.text : C.muted, width: i === 1 ? 2 : 1, dash: i === 1 ? "solid" : "dot" } as never,
  }));
  const annotations = [["P10", mc.p10], ["P50", mc.p50], ["P90", mc.p90]].map(([l, v]) => ({
    x: (v as number) / 1e5, y: 1, yref: "paper" as const, text: l as string, showarrow: false, yanchor: "bottom" as const, font: { color: C.text, size: 11 },
  }));
  const capData: Data[] = [
    { type: "scatter", mode: "lines", x: mc.capital.map((c) => c.day), y: mc.capital.map((c) => c.p90 / 1e7), line: { width: 0 }, showlegend: false, hoverinfo: "skip" },
    { type: "scatter", mode: "lines", x: mc.capital.map((c) => c.day), y: mc.capital.map((c) => c.p10 / 1e7), fill: "tonexty", fillcolor: "rgba(224,96,47,0.18)", line: { width: 0 }, name: "P10–P90", hoverinfo: "skip" },
    { type: "scatter", mode: "lines", x: mc.capital.map((c) => c.day), y: mc.capital.map((c) => c.p50 / 1e7), line: { color: C.c24, width: 2.5 }, name: "Median",
      hovertemplate: "Day %{x}: ₹%{y:.2f} Cr tied up<extra></extra>" },
  ];
  const peak = mc.capital.reduce((a, b) => (b.p50 > a.p50 ? b : a), mc.capital[0]);
  const half = mc.capital.find((c) => c.day > peak.day && c.p50 <= peak.p50 / 2);
  const freed90 = mc.capital.find((c) => c.day > peak.day && c.p50 <= peak.p50 * 0.1);

  const save = () => {
    if (!picks.length) return;
    const s: Saved = { name: `${RISK[inp.risk].label} · ₹${inp.budgetCr} Cr · ${inp.city}`, inp: full, cars: nCars, capital, p10: mc.p10, p50: mc.p50, p90: mc.p90,
      loss: mc.lossProb, days: mc.medianDays, profiles: picks.length };
    setSaved([...saved, s].slice(-3));
  };
  const csv = () => picks.map((p) => ({ model: p.c.model, fuel: p.c.fuel, year: p.c.year, km: p.c.km, count: p.count, max_purchase_price: Math.round(p.c.purchase),
    expected_refurb: Math.round(p.c.refurb), expected_sale_price: Math.round(p.c.sale), expected_median_days: +p.c.medDays.toFixed(0),
    expected_net_margin: Math.round(p.c.net), net_margin_pct: +(p.c.netPct * 100).toFixed(1), past_sales_in_city: p.c.evidence }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <Card title="What to buy next" subtitle="Your constraints. The engine scores every model × year × km × fuel profile for the chosen city.">
          <div className="space-y-4">
            <Field label="Budget" hint={`₹${inp.budgetCr} Cr`}>
              <input type="range" className="single" min={1} max={20} step={0.5} value={inp.budgetCr} onChange={(e) => set("budgetCr", +e.target.value)} aria-label="Budget in crore" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="City"><Select label="City" value={inp.city} onChange={(c) => setInpState({ ...inp, city: c, hub: meta.cities[c].hubs[0].name })}
                options={Object.keys(meta.cities).map((c) => ({ value: c, label: c }))} /></Field>
              <Field label="Hub"><Select label="Hub" value={hubInfo.name} onChange={(h) => set("hub", h)}
                options={meta.cities[inp.city].hubs.map((h) => ({ value: h.name, label: h.name.split(",")[0].replace(" (simulated)", "") }))} /></Field>
            </div>
            <Field label="Risk appetite">
              <Segmented<Risk> label="Risk appetite" value={inp.risk} onChange={(v) => set("risk", v)}
                options={(Object.keys(RISK) as Risk[]).map((k) => ({ value: k, label: RISK[k].label }))} />
              <span className="mt-1 block text-[11px] text-dim">{RISK[inp.risk].note}</span>
            </Field>
            <Field label="Max acceptable days to sell" hint={`${inp.maxDays} days`}>
              <input type="range" className="single" min={15} max={90} step={5} value={inp.maxDays} onChange={(e) => set("maxDays", +e.target.value)} aria-label="Maximum days to sell" />
            </Field>
            <Field label="Target gross margin (minimum)" hint={fmtPct(inp.targetGm, 1)}>
              <input type="range" className="single" min={0.03} max={0.14} step={0.005} value={inp.targetGm} onChange={(e) => set("targetGm", +e.target.value)} aria-label="Target gross margin" />
            </Field>
            <DualRange label="Age (years)" min={1} max={12} step={1} value={inp.age} onChange={(v) => set("age", v)} format={String} />
            <DualRange label="Km driven" min={0} max={150_000} step={5000} value={inp.km} onChange={(v) => set("km", v)} format={fmtKmShort} />
            <Field label="Segments"><Chips label="Segments" options={segOpts} value={inp.segments} onChange={(v) => set("segments", v)} /></Field>
            <Field label="Brands"><Chips label="Brands" options={brandOpts} value={inp.brands} onChange={(v) => set("brands", v)} /></Field>
            <div className="rounded-lg border border-line p-3">
              <div className="mb-2 text-[11px] uppercase tracking-wide text-muted">Holding cost (shared with Overview and Hubs)</div>
              <Field label="% of purchase price per day" hint={`${(settings.holdPctPerDay * 100).toFixed(3)}%`}>
                <input type="range" className="single" min={0.0001} max={0.001} step={0.00005} value={settings.holdPctPerDay}
                  onChange={(e) => setSettings({ ...settings, holdPctPerDay: +e.target.value })} aria-label="Holding cost percent per day" />
              </Field>
              <div className="mt-2">
                <Field label="Fixed per car per day" hint={`₹${settings.holdFixedPerDay}`}>
                  <input type="range" className="single" min={0} max={1500} step={50} value={settings.holdFixedPerDay}
                    onChange={(e) => setSettings({ ...settings, holdFixedPerDay: +e.target.value })} aria-label="Fixed holding cost per day" />
                </Field>
              </div>
            </div>
          </div>
        </Card>

        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="Cars to buy" value={fmtInt(nCars)} sub={`${picks.length} profiles · ${fmtINR(capital)} of ₹${inp.budgetCr} Cr`} />
            <Kpi label="Expected net profit" value={fmtINR(mc.p50)} sub={`P10 ${fmtINR(mc.p10)} · P90 ${fmtINR(mc.p90)}`} tone={mc.p10 > 0 ? "good" : "warn"} />
            <Kpi label="Return on capital" value={capital ? fmtPct(mc.p50 / capital, 1) : "–"} sub={`median ${fmtDays(mc.medianDays)} to sell`} />
            <Kpi label="Chance of a loss" value={fmtPct(mc.lossProb, 0)} tone={mc.lossProb < 0.05 ? "good" : mc.lossProb < 0.2 ? "warn" : "bad"} sub={`${fmtInt(mc.runs)} simulated runs`} />
          </div>
          {nCars > free && (
            <p className="rounded-lg border border-warn/50 bg-warn/10 px-3 py-2 text-xs text-warn">
              ! {nCars} cars but only {free} free slots at {hubInfo.name.split(",")[0]} ({liveAtHub}/{hubInfo.capacity} used). Stagger purchases over {Math.ceil(nCars / Math.max(free, 1))} cycles or split across hubs.
            </p>
          )}
          <Card
            title={`Recommended buy list (${picks.length} profiles)`}
            subtitle={<>Ranked by expected net margin per ₹ invested. Each model is capped at about {RISK[inp.risk].monthsOfSales} month{RISK[inp.risk].monthsOfSales > 1 ? "s" : ""} of its past sales in {inp.city} (sourcing limit). Pay-up-to = what the data says Cars24 typically pays ({fmtPct(R.purchaseCommon, 0)} of fair value; {fmtPct(R.purchaseRare, 0)} for rare brands).</>}
            right={<><SmallButton onClick={() => downloadCsv(csv(), "buy_list")}>CSV</SmallButton><SmallButton onClick={save} title="Save to compare (up to 3)">Save scenario</SmallButton></>}
          >
            <div className="max-h-96 overflow-auto">
              <table className="tabular w-full min-w-[600px] text-left text-xs">
                <thead className="sticky top-0 bg-panel text-muted">
                  <tr>{["Profile", "Buy", "Pay up to", "Expected sale", "Days", "Net / car", "Sold here (12 mo)"].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {picks.map((p) => (
                    <tr key={p.c.key} className="border-t border-line">
                      <td className="px-2 py-1.5">{p.c.year} {p.c.model} {p.c.fuel.toLowerCase()}<div className="text-dim">~{fmtKmShort(p.c.km)} km · 1st owner · local reg</div></td>
                      <td className="px-2 py-1.5 font-semibold">{p.count}×</td>
                      <td className="px-2 py-1.5">{fmtINR(p.c.purchase * 0.97, 1)}–{fmtINR(p.c.purchase * 1.03, 1)}</td>
                      <td className="px-2 py-1.5">{fmtINR(p.c.sale, 1)}</td>
                      <td className="px-2 py-1.5">{Math.round(p.c.medDays)}</td>
                      <td className="px-2 py-1.5">{fmtINR(p.c.net)}<div className="text-dim">{fmtPct(p.c.netPct, 1)}</div></td>
                      <td className="px-2 py-1.5">{p.c.evidence}</td>
                    </tr>
                  ))}
                  {picks.length === 0 && <tr><td colSpan={7} className="px-2 py-6 text-center text-muted">No profile meets these constraints. Lower the margin target, raise the day limit or widen age/km.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="mt-3 border-l-2 border-gold pl-3 text-[13px] leading-snug">
              <span className="mr-1 font-semibold text-gold">So what:</span>
              {picks.length ? <>{cands.length} profiles qualify; the best is <b>{picks[0].c.year} {picks[0].c.model} {picks[0].c.fuel.toLowerCase()}, ~{fmtKmShort(picks[0].c.km)} km</b> at {fmtPct(picks[0].c.perRupee, 1)} net per ₹ invested
                in about {Math.round(picks[0].c.medDays)} days. Expected profit {fmtINR(expNet)} on average; 8 in 10 simulated outcomes land between {fmtINR(mc.p10)} and {fmtINR(mc.p90)}.</>
                : "Nothing qualifies: relax a constraint."}
            </p>
          </Card>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <ChartCard title="Net profit range (Monte Carlo)" subtitle={`${fmtInt(mc.runs)} runs. Each car: days from the survival model, price from the price model's error. Each run also draws one market-wide shock for all cars (assumption: a bad month = +${MARKET_SHOCK.days * 100}% days, −${MARKET_SHOCK.price * 100}% price).`}
              data={hist} height={260} file="profit_distribution" empty={nCars ? null : "No cars selected."}
              layout={{ shapes, annotations, bargap: 0.05, xaxis: { title: { text: "Net profit on the whole buy list (₹ lakh)" } }, yaxis: { title: { text: "Runs" } }, margin: { l: 48, r: 12, t: 22, b: 44 } }}
              csv={() => mc.profits.map((p, i) => ({ run: i + 1, net_profit: Math.round(p) }))}
              sowhat={nCars ? <>Median outcome {fmtINR(mc.p50)}; a bad run (P10) still makes {fmtINR(mc.p10)}. {mc.lossProb > 0 ? `${fmtPct(mc.lossProb, 0)} of runs lose money.` : "No simulated run loses money."}</> : undefined} />
            <ChartCard title="Capital tied up over time" subtitle="Purchases spread over the first 4 weeks; each car frees its capital when it sells." data={capData} height={260} file="capital_over_time"
              empty={nCars ? null : "No cars selected."}
              layout={{ xaxis: { title: { text: "Days from first purchase" } }, yaxis: { title: { text: "₹ Cr" }, rangemode: "tozero" }, showlegend: false }}
              csv={() => mc.capital.map((c) => ({ day: c.day, p10_cr: +(c.p10 / 1e7).toFixed(3), median_cr: +(c.p50 / 1e7).toFixed(3), p90_cr: +(c.p90 / 1e7).toFixed(3) }))}
              sowhat={nCars && peak ? <>Peaks at <b>₹{(peak.p50 / 1e7).toFixed(2)} Cr</b> around day {peak.day}; half is free again by day {half?.day ?? "180+"} and 90% by day {freed90?.day ?? "180+"}.</> : undefined} />
          </div>
        </div>
      </div>

      <Card title="Compare scenarios" subtitle="Save up to 3 scenarios with the button above the buy list. The newest replaces the oldest."
        right={saved.length ? <SmallButton onClick={() => setSaved([])}>Clear</SmallButton> : undefined}>
        {saved.length === 0 ? <p className="text-sm text-muted">No scenarios saved yet. Try the same budget at Conservative and Aggressive and save both.</p> : (
          <div className="overflow-auto">
            <table className="tabular w-full min-w-[560px] text-left text-xs">
              <thead className="text-muted"><tr><th className="px-2 py-1.5 font-medium">Metric</th>{saved.map((s, i) => <th key={i} className="px-2 py-1.5 font-medium text-text">{s.name}</th>)}</tr></thead>
              <tbody>
                {([
                  ["Max days / margin target", (s: Saved) => `${s.inp.maxDays} d · ${fmtPct(s.inp.targetGm, 1)}`],
                  ["Cars (profiles)", (s: Saved) => `${s.cars} (${s.profiles})`],
                  ["Capital deployed", (s: Saved) => fmtINR(s.capital)],
                  ["Net profit P10 / P50 / P90", (s: Saved) => `${fmtINR(s.p10)} / ${fmtINR(s.p50)} / ${fmtINR(s.p90)}`],
                  ["Return on capital (P50)", (s: Saved) => fmtPct(s.p50 / s.capital, 1)],
                  ["Chance of a loss", (s: Saved) => fmtPct(s.loss, 0)],
                  ["Median days to sell", (s: Saved) => fmtDays(s.days)],
                ] as [string, (s: Saved) => string][]).map(([label, f]) => (
                  <tr key={label} className="border-t border-line"><td className="px-2 py-1.5 text-muted">{label}</td>{saved.map((s, i) => <td key={i} className="px-2 py-1.5">{f(s)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

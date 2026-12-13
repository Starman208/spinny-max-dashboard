import { useMemo, useState } from "react";
import { useApp } from "../state";
import { applyFilters } from "../lib/filters";
import { fairPrice, inputFromRow, logDaysMu } from "../lib/models";
import { remainingMedian } from "../lib/sim";
import { daysOwned } from "../lib/data";
import { groupBy, median } from "../lib/stats";
import { fmtDays, fmtINR, fmtInt, fmtPct } from "../lib/format";
import { Card, Field, Kpi, SmallButton } from "../components/ui";
import { downloadCsv } from "../lib/csv";
import type { Row } from "../lib/types";

const hubShort = (h: string) => h.split(",")[0].replace(" (simulated)", "");

export default function Logistics() {
  const { data, filters, settings } = useApp();
  const { meta, models: M } = data;
  const snap = meta.snapshot_date;
  const cities = Object.keys(meta.cities);
  const sigma = M.days_to_sell.sigma;
  const saleRatio = ((M.empirical.sale_to_last_listed as { mean: number }) ?? { mean: 0.985 }).mean;
  const daily = (r: Row) => r.purchase! * settings.holdPctPerDay + settings.holdFixedPerDay;

  // ---------------------------------------------------------------- transport cost matrix (editable)
  const dist = (a: string, b: string) => (a === b ? 0 : meta.city_distance_km[a]?.[b] ?? meta.city_distance_km[b]?.[a] ?? 1500);
  const defaultCost = (a: string, b: string) => (a === b ? meta.transport.same_city_inr : meta.transport.fixed_inr + meta.transport.per_km_inr * dist(a, b));
  const [costs, setCosts] = useState<Record<string, number>>({});
  const cost = (a: string, b: string) => costs[[a, b].sort().join("|")] ?? defaultCost(a, b);
  const transitDays = (a: string, b: string) => (a === b ? 0 : Math.ceil(dist(a, b) / meta.transport.km_per_transit_day) + meta.transport.extra_transit_days);

  // ---------------------------------------------------------------- controls
  const [minAge, setMinAge] = useState(21);
  const [threshold, setThreshold] = useState(25_000);
  const [ageingDays, setAgeingDays] = useState(45);
  const [clearIn, setClearIn] = useState(21);
  const [maxCut, setMaxCut] = useState(0.1);
  const [caps, setCaps] = useState<Record<string, number>>({});

  const live = useMemo(() => applyFilters(data.rows, { ...filters, platform: "Spinny" }).filter((r) => r.platform === "Spinny" && r.live), [data.rows, filters]);
  const liveAll = useMemo(() => data.rows.filter((r) => r.platform === "Spinny" && r.live), [data.rows]);
  const capOf = (hub: string, city: string) => caps[hub] ?? meta.cities[city].hubs.find((h) => h.name === hub)?.capacity ?? 0;
  const freeAt = (city: string) => meta.cities[city].hubs
    .map((h) => ({ hub: h.name, free: capOf(h.name, city) - liveAll.filter((r) => r.hub === h.name).length }))
    .sort((a, b) => b.free - a.free)[0];

  // ---------------------------------------------------------------- transfer recommender
  const evals = useMemo(() => live.filter((r) => r.ageOnSite > minAge).map((r) => {
    const piNow = r.price / r.fair;
    const here = inputFromRow(r, meta, { priceIndex: piNow, date: snap });
    const muHere = logDaysMu(M, here);
    const remainHere = remainingMedian(muHere, sigma, r.ageOnSite);
    const fairHere = fairPrice(M, here);
    const options = cities.filter((c) => c !== r.city).map((city) => {
      const x = inputFromRow(r, meta, { city, priceIndex: piNow, date: snap });
      const priceNew = fairPrice(M, x) * piNow;
      const daysNew = Math.exp(logDaysMu(M, x));
      const transit = transitDays(r.city, city);
      const priceGain = (priceNew - r.price) * saleRatio;
      const holdSaved = daily(r) * (remainHere - (transit + daysNew));
      const tc = cost(r.city, city);
      return { city, priceNew, daysNew, transit, priceGain, holdSaved, tc, gain: priceGain + holdSaved - tc };
    }).sort((a, b) => b.gain - a.gain);
    return { r, piNow, remainHere, fairHere, best: options[0], options };
  }), [live, minAge, meta, M, sigma, snap, saleRatio, settings, costs]);
  const recs = evals.filter((e) => e.best && e.best.gain > threshold).sort((a, b) => b.best.gain - a.best.gain);
  const totalGain = recs.reduce((s, e) => s + e.best.gain, 0);
  const groups = Array.from(groupBy(recs, (e) => `${e.r.year}|${e.r.model}|${e.r.fuel}|${e.r.hub}|${e.best.city}`)).map(([, es]) => ({
    es, r: es[0].r, to: es[0].best.city, gain: es.reduce((s, e) => s + e.best.gain, 0),
  })).sort((a, b) => b.gain - a.gain);
  const sources = Array.from(groupBy(recs, (e) => `${e.r.city}|${e.r.fuel}`))
    .map(([k, es]) => ({ city: k.split("|")[0], fuel: k.split("|")[1], es, gain: es.reduce((s, e) => s + e.best.gain, 0) }))
    .sort((a, b) => b.gain - a.gain);
  const top = sources[0];
  const destLoad = Array.from(groupBy(recs, (e) => e.best.city)).map(([city, es]) => ({ city, n: es.length, ...freeAt(city) }));
  const overloaded = destLoad.filter((d) => d.n > d.free);

  // ---------------------------------------------------------------- ageing + suggested cut
  const beta = M.days_to_sell.coef.log_price_index;
  const ageing = live.filter((r) => r.ageOnSite > ageingDays).map((r) => {
    const piNow = r.price / r.fair;
    const mu = logDaysMu(M, inputFromRow(r, meta, { priceIndex: piNow, date: snap }));
    // a cut works like a fresh listing at the new price: median days = exp(mu + beta*ln(new/now)) <= clearIn
    const piTarget = piNow * Math.exp((Math.log(clearIn) - mu) / beta);
    const rawCut = Math.max(0, 1 - piTarget / piNow);
    const cut = Math.min(rawCut, maxCut);
    const daysAfter = Math.exp(mu + beta * Math.log(1 - cut));
    const newPrice = Math.round((r.price * (1 - cut)) / 1000) * 1000;
    const held = daysOwned(r, snap) * daily(r);
    const transfer = evals.find((e) => e.r.id === r.id && e.best.gain > threshold);
    return { r, piNow, cut, rawCut, daysAfter, newPrice, held, transfer };
  }).sort((a, b) => b.r.ageOnSite - a.r.ageOnSite);
  const bigCuts = ageing.filter((a) => a.rawCut > maxCut);

  // ---------------------------------------------------------------- hub capacity
  const hubs = cities.flatMap((city) => meta.cities[city].hubs.map((h) => {
    const n = liveAll.filter((r) => r.hub === h.name).length;
    const cap = capOf(h.name, city);
    const inbound = recs.filter((e) => freeAt(e.best.city)?.hub === h.name).length;
    return { city, hub: h.name, n, cap, util: cap ? n / cap : 0, inbound };
  }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Live cars checked" value={fmtInt(evals.length)} sub={`listed > ${minAge} days (of ${live.length} live)`} />
        <Kpi label="Transfers recommended" value={fmtInt(recs.length)} tone={recs.length ? "good" : undefined} sub={`gain > ${fmtINR(threshold)} each`} />
        <Kpi label="Total expected gain" value={fmtINR(totalGain)} sub="after transport and transit holding cost" />
        <Kpi label={`Ageing > ${ageingDays} days`} value={fmtInt(ageing.length)} tone={ageing.length ? "warn" : "good"} sub={`${fmtINR(ageing.reduce((s, a) => s + a.held, 0))} holding cost so far`} />
      </div>

      <Card title="Transfer recommender"
        subtitle="For each slow live car: (expected price at the other hub − price here) + holding cost saved by selling sooner − transport − holding during transit. Re-registration status changes with the city."
        right={<SmallButton onClick={() => downloadCsv(recs.map((e) => ({ id: e.r.id, car: `${e.r.year} ${e.r.model} ${e.r.fuel}`, km: e.r.km, from_hub: e.r.hub, to_city: e.best.city,
          days_listed: e.r.ageOnSite, price_here: e.r.price, price_there: Math.round(e.best.priceNew), expected_remaining_days_here: Math.round(e.remainHere),
          expected_days_there_incl_transit: Math.round(e.best.daysNew + e.best.transit), transport_cost: e.best.tc, net_gain: Math.round(e.best.gain) })), "transfers")}>CSV</SmallButton>}>
        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <Field label="Consider cars listed longer than" hint={`${minAge} days`}>
            <input type="range" className="single" min={0} max={90} step={1} value={minAge} onChange={(e) => setMinAge(+e.target.value)} aria-label="Minimum days listed" />
          </Field>
          <Field label="Recommend if net gain above" hint={fmtINR(threshold)}>
            <input type="range" className="single" min={0} max={200_000} step={5000} value={threshold} onChange={(e) => setThreshold(+e.target.value)} aria-label="Gain threshold" />
          </Field>
        </div>
        <ul className="space-y-2">
          {groups.slice(0, 12).map((g) => (
            <li key={g.r.id} className="rounded-lg border border-line bg-panel2 p-3 text-sm">
              <div>
                <b>Move {g.es.length} × {g.r.year} {g.r.model} {g.r.fuel.toLowerCase()}</b> from {hubShort(g.r.hub)} → <b>{g.to}</b>
                <span className="ml-1 text-good">net gain {fmtINR(g.gain)}</span>
              </div>
              <div className="mt-0.5 text-xs text-muted">
                {g.es.map((e) => (
                  <span key={e.r.id} className="mr-3 inline-block">
                    {fmtInt(e.r.km)} km, {e.r.ageOnSite}d listed: price {fmtINR(e.r.price)} → {fmtINR(e.best.priceNew)}, ~{Math.round(e.remainHere)} more days here vs {Math.round(e.best.transit + e.best.daysNew)} there (incl. {e.best.transit}d transit), transport {fmtINR(e.best.tc)}
                  </span>
                ))}
              </div>
            </li>
          ))}
          {groups.length === 0 && <li className="text-sm text-muted">No transfer clears the threshold. Lower it, or include younger listings.</li>}
        </ul>
        {overloaded.length > 0 && (
          <p className="mt-3 rounded-lg border border-warn/50 bg-warn/10 px-3 py-2 text-xs text-warn">
            ! Not enough space: {overloaded.map((d) => `${d.city} needs ${d.n} slots, best hub has ${Math.max(d.free, 0)} free`).join("; ")}. Do the top transfers first.
          </p>
        )}
        <p className="mt-3 border-l-2 border-gold pl-3 text-[13px] leading-snug">
          <span className="mr-1 font-semibold text-gold">So what:</span>
          {top ? <>{recs.length} transfer{recs.length === 1 ? "" : "s"} worth {fmtINR(totalGain)} in total. Biggest source of value: <b>{top.fuel.toLowerCase()} cars in {top.city}</b>{" "}
            ({top.es.length} car{top.es.length === 1 ? "" : "s"}, {fmtPct(top.gain / totalGain, 0)} of the gain, median age {median(top.es.map((e) => e.r.age))} yrs):
            the same car is worth a median {fmtPct(median(top.es.map((e) => e.best.priceNew / e.r.price - 1)) ?? 0, 0)} more elsewhere
            {(median(top.es.map((e) => e.remainHere - e.best.daysNew - e.best.transit)) ?? 0) > 0 ? " and sells sooner" : ", even after a slower sale"}.</>
            : "Nothing to move at these settings."}
        </p>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={`Ageing stock: listed over ${ageingDays} days`} subtitle={`Cut needed to sell within ${clearIn} days (median), capped at the max cut, using the price elasticity (~${beta.toFixed(1)}% fewer days per 1% cheaper). A cut is treated like a fresh listing at the new price.`}
          right={<SmallButton onClick={() => downloadCsv(ageing.map((a) => ({ id: a.r.id, car: `${a.r.year} ${a.r.model}`, hub: a.r.hub, days_listed: a.r.ageOnSite, price: a.r.price,
            suggested_cut_pct: +(a.cut * 100).toFixed(1), cut_needed_pct: +(a.rawCut * 100).toFixed(1), expected_days_after: Math.round(a.daysAfter), new_price: a.newPrice, holding_cost_so_far: Math.round(a.held), transfer_gain: a.transfer ? Math.round(a.transfer.best.gain) : null })), "ageing_stock")}>CSV</SmallButton>}>
          <div className="mb-3 grid grid-cols-3 gap-3">
            <Field label="Ageing after" hint={`${ageingDays} days`}>
              <input type="range" className="single" min={15} max={90} step={5} value={ageingDays} onChange={(e) => setAgeingDays(+e.target.value)} aria-label="Ageing threshold" />
            </Field>
            <Field label="Clear within" hint={`${clearIn} days`}>
              <input type="range" className="single" min={7} max={45} step={1} value={clearIn} onChange={(e) => setClearIn(+e.target.value)} aria-label="Target days to clear" />
            </Field>
            <Field label="Max cut" hint={fmtPct(maxCut, 0)}>
              <input type="range" className="single" min={0.03} max={0.2} step={0.01} value={maxCut} onChange={(e) => setMaxCut(+e.target.value)} aria-label="Maximum price cut" />
            </Field>
          </div>
          <div className="max-h-80 overflow-auto">
            <table className="tabular w-full text-left text-xs">
              <thead className="sticky top-0 bg-panel text-muted"><tr>{["Car", "Listed", "Price", "Cut", "Held so far"].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {ageing.map((a) => (
                  <tr key={a.r.id} className="border-t border-line">
                    <td className="px-2 py-1.5">{a.r.year} {a.r.model}<div className="text-dim">{hubShort(a.r.hub)} · {a.r.fuel}</div></td>
                    <td className="px-2 py-1.5">{a.r.ageOnSite}d</td>
                    <td className="px-2 py-1.5">{fmtINR(a.r.price, 2)}<div className="text-dim">{fmtPct(a.piNow - 1, 0)} vs fair</div></td>
                    <td className={`px-2 py-1.5 font-semibold ${a.rawCut > maxCut ? "text-bad" : a.cut > 0 ? "text-warn" : "text-good"}`}>
                      {a.cut > 0 ? `−${fmtPct(a.cut, 1)}${a.rawCut > maxCut ? " (max)" : ""}` : "none"}
                      <div className="font-normal text-dim">{a.cut > 0 ? `to ${fmtINR(a.newPrice, 1)} · ~${Math.round(a.daysAfter)}d` : "price is fine"}</div>
                      {a.transfer && <div className="font-normal text-good">or move → {a.transfer.best.city}</div>}
                    </td>
                    <td className="px-2 py-1.5">{fmtINR(a.held)}</td>
                  </tr>
                ))}
                {ageing.length === 0 && <tr><td colSpan={5} className="px-2 py-4 text-center text-muted">No live car is past the ageing threshold.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="mt-3 border-l-2 border-gold pl-3 text-[13px] leading-snug">
            <span className="mr-1 font-semibold text-gold">So what:</span>
            {ageing.length ? <>{ageing.length} ageing car{ageing.length === 1 ? "" : "s"}; median suggested cut {fmtPct(median(ageing.map((a) => a.cut)) ?? 0, 1)}.
              {bigCuts.length > 0 && <> {bigCuts.length} can't hit {clearIn} days within a {fmtPct(maxCut, 0)} cut: move them or consider a trade sale.</>}
              {ageing.some((a) => a.transfer) && <> {ageing.filter((a) => a.transfer).length} of them have a profitable transfer instead.</>}</> : "No ageing stock at this threshold."}
          </p>
        </Card>

        <div className="space-y-4">
          <Card title="Hub capacity" subtitle="Live stock vs capacity (editable). Inbound = recommended transfers that would go to this hub.">
            <ul className="space-y-2.5">
              {hubs.map((h) => {
                const tone = h.util >= 0.9 ? "bad" : h.util >= 0.75 ? "warn" : "good";
                return (
                  <li key={h.hub} className="text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">{hubShort(h.hub)} <span className="text-dim">· {h.city}</span></span>
                      <span className="flex shrink-0 items-center gap-1.5 tabular">
                        {h.n} /
                        <input type="number" min={1} value={h.cap} aria-label={`Capacity of ${h.hub}`}
                          onChange={(e) => setCaps({ ...caps, [h.hub]: Math.max(1, +e.target.value || 1) })}
                          className="w-12 rounded border border-line bg-panel2 px-1 py-0.5 text-text" />
                        <span className={`w-12 text-right font-semibold text-${tone}`}>{tone === "bad" ? "▲ full" : tone === "warn" ? "tight" : "space"}</span>
                      </span>
                    </div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-line">
                      <div className="h-full rounded-full" style={{ width: `${Math.min(100, h.util * 100)}%`, background: h.util >= 0.9 ? "#b3261e" : h.util >= 0.75 ? "#d9a13b" : "#2a7f8f" }} />
                    </div>
                    {h.inbound > 0 && <div className="mt-0.5 text-dim">+{h.inbound} inbound from transfers</div>}
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title="Transport cost per car (₹)" subtitle={`Defaults: ₹${fmtInt(meta.transport.fixed_inr)} + ₹${meta.transport.per_km_inr}/km by road; ₹${fmtInt(meta.transport.same_city_inr)} within a city. Click a cell to edit.`}
            right={Object.keys(costs).length ? <SmallButton onClick={() => setCosts({})}>Reset</SmallButton> : undefined}>
            <div className="overflow-auto">
              <table className="tabular w-full min-w-[460px] text-left text-xs">
                <thead className="text-muted"><tr><th className="px-1 py-1" />{cities.map((c) => <th key={c} className="px-1 py-1 font-medium">{c.replace(" Tricity", "").replace("Delhi NCR", "Delhi")}</th>)}</tr></thead>
                <tbody>
                  {cities.map((a) => (
                    <tr key={a} className="border-t border-line">
                      <td className="px-1 py-1 text-muted">{a.replace(" Tricity", "").replace("Delhi NCR", "Delhi")}</td>
                      {cities.map((b) => (
                        <td key={b} className="px-1 py-1">
                          {a === b ? <span className="text-dim">{fmtInt(cost(a, b))}</span> : (
                            <input type="number" step={1000} value={Math.round(cost(a, b))} aria-label={`Transport cost ${a} to ${b}`}
                              onChange={(e) => setCosts({ ...costs, [[a, b].sort().join("|")]: Math.max(0, +e.target.value || 0) })}
                              className={`w-16 rounded border bg-panel2 px-1 py-0.5 ${costs[[a, b].sort().join("|")] != null ? "border-gold text-gold" : "border-line text-text"}`} />
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] text-dim">Transit time = distance ÷ {meta.transport.km_per_transit_day} km/day + {meta.transport.extra_transit_days} day for handover. Median days here: {fmtDays(median(live.map((r) => r.ageOnSite)))} listed so far.</p>
          </Card>
        </div>
      </div>
    </div>
  );
}

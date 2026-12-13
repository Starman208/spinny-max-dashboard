import { useState, type ReactNode } from "react";
import { useApp } from "../state";
import { fmtInt, fmtPct } from "../lib/format";
import { Card, Kpi, SmallButton } from "../components/ui";
import { downloadCsv } from "../lib/csv";

interface Step { step: string; rows: number; note: string }
interface Check { pattern: number; check: string; planted: number | string; recovered: number | null; lo: number | null; hi: number | null; n: number; result: string }
interface MethodJson {
  cleaning: { table: string; steps: Step[] }[];
  validation: { run_date: string; n_pass: number; n_patterns: number; checks: Check[]; realism: string[] };
  model_accuracy: {
    fair_price: Record<string, number>; days_to_sell: Record<string, number>;
    elasticity: { coef_log_price_index: number; ci99: [number, number]; plain: string };
  };
  calibration_notes: string; calibration_samples: number; pattern_names: Record<string, string>;
  clean_schema: { spinny: string[]; cars24: string[] };
  limitations: string[]; real_data_plan: string[]; built_with: string;
}

// ---------------------------------------------------------------- tiny markdown renderer (headings, bold, code, lists, tables)
function inline(s: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g).map((p, i) =>
    p.startsWith("**") ? <b key={i}>{p.slice(2, -2)}</b>
      : p.startsWith("`") ? <code key={i} className="rounded bg-panel2 px-1 text-[0.92em]">{p.slice(1, -1)}</code>
        : p.startsWith("*") && p.length > 2 ? <i key={i}>{p.slice(1, -1)}</i> : p);
}
function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const out: ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    if (l.startsWith("#")) {
      const lvl = l.match(/^#+/)![0].length;
      if (lvl > 1) out.push(<h4 key={i} className="mt-4 mb-1.5 text-sm font-semibold text-gold">{inline(l.replace(/^#+\s*/, ""))}</h4>);
      continue;
    }
    if (l.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith("|")) {
        if (!/^\|[\s:|-]+\|$/.test(lines[i])) rows.push(lines[i].split("|").slice(1, -1).map((c) => c.trim()));
        i++;
      }
      i--;
      out.push(
        <div key={i} className="my-2 overflow-auto">
          <table className="w-full min-w-[480px] text-left text-xs">
            <thead className="text-muted"><tr>{rows[0].map((c, j) => <th key={j} className="px-2 py-1 font-medium">{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.slice(1).map((r, k) => <tr key={k} className="border-t border-line">{r.map((c, j) => <td key={j} className="px-2 py-1 align-top">{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*[-*] /.test(l)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*] /.test(lines[i])) { items.push(lines[i].replace(/^\s*[-*] /, "")); i++; }
      i--;
      out.push(<ul key={i} className="my-1.5 list-disc space-y-1 pl-5">{items.map((t, k) => <li key={k}>{inline(t)}</li>)}</ul>);
      continue;
    }
    out.push(<p key={i} className="my-1.5">{inline(l)}</p>);
  }
  return <div className="text-[13px] leading-relaxed text-text/90">{out}</div>;
}

const isRatio = (c: Check) => typeof c.planted === "number" && c.planted > 0.3 && c.planted < 4 && !/pts|share|%|rate|discount|corr/i.test(c.check);
const fmtVal = (c: Check, v: number | string | null) => {
  if (v == null) return "–";
  if (typeof v === "string") return v === "rule" ? "rule check" : v;
  return isRatio(c) ? `×${v.toFixed(2)}` : typeof c.planted === "number" && Math.abs(c.planted) < 1 ? (v * 100).toFixed(1) : v.toFixed(2);
};

export default function Method() {
  const { data } = useApp();
  const m = data.method as MethodJson;
  const [showNotes, setShowNotes] = useState(false);
  const [showChecks, setShowChecks] = useState(false);
  const fp = m.model_accuracy.fair_price;
  const ds = m.model_accuracy.days_to_sell;
  const el = m.model_accuracy.elasticity;
  const byPattern = Object.keys(m.pattern_names).map(Number).map((p) => {
    const cs = m.validation.checks.filter((c) => c.pattern === p);
    return { p, name: m.pattern_names[p], cs, pass: !cs.some((c) => c.result === "FAIL"), lowN: cs.filter((c) => c.result.startsWith("LOW")).length };
  });
  const [spLog, c24Log] = m.cleaning;
  const rowsOf = (t: typeof spLog, k: string) => t.steps.find((s) => s.step === k)?.rows ?? 0;
  const realism = m.validation.realism.filter((r) => !r.startsWith("Price model")).map((r) => r.replace(/\*\*/g, ""));

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-gold/50 bg-gold/10 p-4 text-sm leading-relaxed">
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-gold">Read this first</div>
        <p>
          <b>Every car, price, margin and day count on this dashboard is simulated.</b> The simulation was calibrated on {fmtInt(m.calibration_samples)} rows
          read by hand from 4 public listing pages on 12 Dec 2026. Nothing here is a real Spinny or Cars24 figure. The point is the <b>method</b>:
          the same tool would run on real data (see the bottom of this page).
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Planted patterns recovered" value={`${m.validation.n_pass} / ${m.validation.n_patterns}`} tone={m.validation.n_pass === m.validation.n_patterns ? "good" : "warn"} sub={`${m.validation.checks.length} checks, 99% intervals`} />
        <Kpi label="Fair-price error (holdout)" value={fmtPct(fp.median_abs_pct_error_listed_holdout, 1)} sub={`median; R² ${fp.r2_log_holdout.toFixed(3)} on log price`} />
        <Kpi label="Days model ranking accuracy" value={fmtPct(ds.concordance_holdout, 0)} sub={`${fmtPct(ds.share_within_2x_holdout, 0)} of holdout cars within 2× of prediction`} />
        <Kpi label="Rows cleaned" value={fmtInt(rowsOf(spLog, "Rows in") + rowsOf(c24Log, "Rows in"))} sub={`→ ${fmtInt(rowsOf(spLog, "Rows out") + rowsOf(c24Log, "Rows out"))} after fixes and drops`} />
      </div>

      <Card title="How it was built" subtitle="Four steps; each one is a script you can re-run.">
        <ol className="grid gap-3 text-[13px] leading-snug md:grid-cols-4">
          {[
            ["1. Calibrate", "Read 4 public luxury listing pages (Spinny and Cars24, Delhi NCR and Bengaluru) to set realistic ranges: stock counts, prices, km, registration codes, hub names."],
            ["2. Simulate", "Generate ~2,200 cars over 12 months. Prices come from new-car price × depreciation × km × owners × city; days-to-sell from segment × city × 15 planted business patterns × random noise."],
            ["3. Clean", "The raw files are deliberately messy (\"₹25.90 lakh\", \"MERCEDES\", duplicates, impossible km). A cleaning script fixes them and logs every rule."],
            ["4. Model", "A regression for fair price, a survival model for days-to-sell (handles unsold cars correctly), and price elasticity. Coefficients are exported so the browser can run what-ifs."],
          ].map(([h, t]) => (
            <li key={h} className="rounded-lg border border-line bg-panel2 p-3"><div className="mb-1 font-semibold text-gold">{h}</div><div className="text-muted">{t}</div></li>
          ))}
        </ol>
      </Card>

      <Card title="Planted pattern validation" subtitle="15 business patterns were planted in the simulation. A separate script re-estimates each one from the cleaned data alone. PASS = the planted value falls inside the recovered 99% interval (or within tolerance). The dashboard never reads these answers: every chart finds the patterns from the data."
        right={<><SmallButton onClick={() => setShowChecks(!showChecks)} active={showChecks}>{showChecks ? "Hide detail" : "All checks"}</SmallButton>
          <SmallButton onClick={() => downloadCsv(m.validation.checks.map((c) => ({ ...c, name: m.pattern_names[c.pattern] })), "pattern_validation")}>CSV</SmallButton></>}>
        {!showChecks ? (
          <ul className="grid gap-x-6 gap-y-1.5 text-[13px] sm:grid-cols-2">
            {byPattern.map((b) => (
              <li key={b.p} className="flex items-start gap-2">
                <span className={`mt-px shrink-0 rounded px-1.5 text-[11px] font-semibold ${b.pass ? "bg-good/15 text-good" : "bg-bad/15 text-bad"}`}>{b.pass ? "✓ PASS" : "✗ FAIL"}</span>
                <span><span className="text-dim">#{b.p}</span> {b.name} <span className="text-dim">({b.cs.length} check{b.cs.length === 1 ? "" : "s"}{b.lowN ? `, ${b.lowN} too small to grade` : ""})</span></span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="max-h-[28rem] overflow-auto">
            <table className="tabular w-full min-w-[560px] text-left text-xs">
              <thead className="sticky top-0 bg-panel text-muted"><tr>{["#", "Check", "Planted", "Recovered (99% range)", "n", ""].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {m.validation.checks.map((c, i) => (
                  <tr key={i} className="border-t border-line">
                    <td className="px-2 py-1.5 text-dim">{c.pattern}</td>
                    <td className="px-2 py-1.5">{c.check}</td>
                    <td className="px-2 py-1.5">{fmtVal(c, c.planted)}</td>
                    <td className="px-2 py-1.5">{c.recovered == null ? <span className="text-dim">see check text</span> : <>{fmtVal(c, c.recovered)} <span className="text-dim">({fmtVal(c, c.lo)} to {fmtVal(c, c.hi)})</span></>}</td>
                    <td className="px-2 py-1.5 text-dim">{fmtInt(c.n)}</td>
                    <td className={`px-2 py-1.5 font-semibold ${c.result === "PASS" ? "text-good" : c.result === "FAIL" ? "text-bad" : "text-dim"}`}>{c.result.startsWith("LOW") ? "too few cars" : c.result}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-dim">× = multiplier on price or days. Other values are percentage points or shares. "Too few cars" = under the minimum sample, so not graded. Run {m.validation.run_date} by data/validate.py.</p>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Model accuracy" subtitle="Measured on a 20% holdout the models never saw, then refitted on all data.">
          <dl className="space-y-2.5 text-[13px]">
            <div><dt className="font-semibold">Fair-price model</dt>
              <dd className="text-muted">Regression of log price on model, age, km band, fuel × city × age (diesel rule), owners, registration, month. Holdout R² {fp.r2_log_holdout.toFixed(3)}; typical error {fmtPct(fp.median_abs_pct_error_listed_holdout, 1)} on listed price
                ({fmtPct(fp.median_abs_pct_error_sale_holdout, 1)} on final sale price); 9 in 10 cars within {fmtPct(fp.p90_abs_pct_error_listed_holdout, 1)}. Trained on {fmtInt(fp.n_train)} cars.</dd></div>
            <div><dt className="font-semibold">Days-to-sell model (survival)</dt>
              <dd className="text-muted">Log-normal survival model: unsold cars count as "at least N days" instead of being dropped, which avoids flattering the averages.
                It ranks pairs of cars correctly {fmtPct(ds.concordance_holdout, 0)} of the time; {fmtPct(ds.share_within_2x_holdout, 0)} of holdout cars sold within 2× of the predicted median. Day counts are naturally noisy, so it predicts ranges, not exact days.</dd></div>
            <div><dt className="font-semibold">Price elasticity</dt>
              <dd className="text-muted">{el.plain} (99% interval for the coefficient: {el.ci99[0].toFixed(1)} to {el.ci99[1].toFixed(1)}). This drives the price sliders, repricing and suggested cuts.</dd></div>
          </dl>
        </Card>

        <Card title="Realism checks" subtitle="Targets from the brief vs what the simulation produced.">
          <ul className="list-disc space-y-1.5 pl-5 text-[13px]">{realism.map((r) => <li key={r}>{r}</li>)}</ul>
        </Card>
      </div>

      <Card title="Cleaning log" subtitle="Every rule the cleaner applied, and how many rows it touched. The raw data was deliberately made to look scraped.">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {m.cleaning.map((t) => (
            <div key={t.table} className="overflow-auto">
              <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t.table}</div>
              <table className="tabular w-full text-left text-xs">
                <tbody>
                  {t.steps.filter((s) => s.rows > 0 || s.step.startsWith("Rows")).map((s) => (
                    <tr key={s.step} className={`border-t border-line ${s.step.startsWith("Rows") ? "font-semibold" : ""}`}>
                      <td className="px-2 py-1">{s.step}</td><td className="px-2 py-1 text-right">{fmtInt(s.rows)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </Card>

      <Card title="Calibration notes" subtitle="What was seen on real public pages, and how it set the simulation's ranges."
        right={<SmallButton onClick={() => setShowNotes(!showNotes)} active={showNotes}>{showNotes ? "Hide" : "Read notes"}</SmallButton>}>
        {showNotes ? <Markdown text={m.calibration_notes} /> : (
          <p className="text-[13px] text-muted">4 public pages read once on 12 Dec 2026 (no logins, no hidden APIs): Spinny luxury showed about 50 cars in Delhi NCR and 41 in Bengaluru;
            Cars24 Luxe showed 47 in Delhi NCR (17 of them Cars24-owned) and 31 in Bengaluru (6 owned). Premium mass-market models in Cars24's Luxe filter (Fortuner, Gloster and similar) are excluded here.</p>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Limitations" subtitle="What this build can and cannot tell you.">
          <ul className="list-disc space-y-1.5 pl-5 text-[13px]">
            {m.limitations.map((l) => <li key={l}>{l}</li>)}
            <li>Assumptions you can change on the dashboard: holding cost (0.035%/day + ₹350/day), hub capacities, transport costs, and the procurement simulator's market-shock size.</li>
            <li>The procurement simulator assumes first-owner, locally registered cars bought at the typical purchase ratio seen in the data.</li>
          </ul>
        </Card>
        <Card title="How this would run on real data" subtitle="The dashboard only reads JSON files. Swap the files and every chart updates.">
          <ol className="list-decimal space-y-1.5 pl-5 text-[13px]">
            <li>A real export (internal stock data; Cars24 public listing snapshots) goes through <code className="rounded bg-panel2 px-1">scrapers/adapter_template.py</code>, which renames columns and maps statuses and cities.</li>
            <li>The same cleaning, model and export scripts run unchanged and write <code className="rounded bg-panel2 px-1">data/live/</code>.</li>
            <li>The header toggle switches Simulated → Live. No dashboard code changes.</li>
          </ol>
          <div className="mt-3 text-[11px] text-dim">
            Clean schema, Spinny ({m.clean_schema.spinny.length} fields): {m.clean_schema.spinny.filter((c) => !c.endsWith("_imputed")).join(", ")}.
            <br />Cars24 ({m.clean_schema.cars24.length} fields, public view only, no costs or margins): {m.clean_schema.cars24.filter((c) => !c.endsWith("_imputed")).join(", ")}.
          </div>
        </Card>
      </div>

      <p className="pb-2 text-center text-sm text-gold">{m.built_with}</p>
    </div>
  );
}

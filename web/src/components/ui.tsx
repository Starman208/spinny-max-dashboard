import { useRef, useState, type ReactNode } from "react";
import type { Data, Layout, PlotMouseEvent } from "plotly.js";
import Plot, { downloadPng } from "./Plot";
import { downloadCsv } from "../lib/csv";

export function Card({ title, subtitle, children, right, className = "" }: {
  title?: string; subtitle?: ReactNode; children: ReactNode; right?: ReactNode; className?: string;
}) {
  return (
    <section className={`rounded-2xl border border-line/70 bg-panel p-4 shadow-card sm:p-5 ${className}`}>
      {(title || right) && (
        <header className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title && <h2 className="text-[13px] font-semibold uppercase tracking-[0.12em] text-text">{title}</h2>}
            {subtitle && <p className="mt-1 text-xs leading-snug text-muted">{subtitle}</p>}
          </div>
          {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/** Rule-generated takeaway under each chart. */
export function SoWhat({ children }: { children: ReactNode }) {
  return (
    <p className="mt-3 border-l-2 border-gold pl-3 text-[13px] leading-snug text-text">
      <span className="mr-1 font-semibold text-gold">So what:</span>
      {children}
    </p>
  );
}

export function SmallButton({ children, onClick, title, active }: {
  children: ReactNode; onClick: () => void; title?: string; active?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`rounded-md border px-2.5 py-1 text-xs transition ${
        active ? "border-gold bg-gold/15 text-gold" : "border-line text-muted hover:border-dim hover:text-text"
      }`}
    >
      {children}
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg border border-line p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-md px-2.5 py-1 text-xs whitespace-nowrap ${
            value === o.value ? "bg-gold/20 text-gold" : "text-muted hover:text-text"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function ChartCard(props: {
  title: string; subtitle?: ReactNode; data: Data[]; layout?: Partial<Layout>; height?: number;
  sowhat?: ReactNode; controls?: ReactNode; csv?: () => Record<string, unknown>[]; file: string;
  onClick?: (e: PlotMouseEvent) => void; footer?: ReactNode; empty?: string | null;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  return (
    <Card
      title={props.title}
      subtitle={props.subtitle}
      right={
        <>
          {props.controls}
          {props.csv && <SmallButton title="Download the data behind this chart" onClick={() => downloadCsv(props.csv!(), props.file)}>CSV</SmallButton>}
          <SmallButton title="Download this chart as an image" onClick={() => downloadPng(ref.current, props.file)}>PNG</SmallButton>
        </>
      }
    >
      {props.empty ? (
        <div className="grid place-items-center rounded-lg border border-dashed border-line text-sm text-muted" style={{ height: props.height ?? 320 }}>
          {props.empty}
        </div>
      ) : (
        <Plot data={props.data} layout={props.layout} height={props.height} onClick={props.onClick} divRef={ref} ariaLabel={props.title} />
      )}
      {props.sowhat && <SoWhat>{props.sowhat}</SoWhat>}
      {props.footer}
    </Card>
  );
}

export function Kpi({ label, value, sub, tone, note }: {
  label: string; value: ReactNode; sub?: ReactNode; tone?: "good" | "warn" | "bad"; note?: string;
}) {
  const toneCls = tone === "good" ? "text-good" : tone === "warn" ? "text-warn" : tone === "bad" ? "text-bad" : "text-text";
  return (
    <div className="rounded-2xl border border-line/70 bg-panel px-4 py-3.5 shadow-card">
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.1em] text-muted">
        {label}
        {note && <span className="rounded border border-gold/40 px-1 text-[9px] normal-case tracking-normal text-gold">{note}</span>}
      </div>
      <div className={`tabular mt-1 text-2xl font-semibold leading-tight sm:text-[28px] ${toneCls}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 flex justify-between text-[11px] uppercase tracking-wide text-muted">
        <span>{label}</span>
        {hint && <span className="normal-case tracking-normal text-text">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function Select<T extends string | number>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <select
      aria-label={label}
      value={String(value)}
      onChange={(e) => {
        const o = options.find((x) => String(x.value) === e.target.value);
        if (o) onChange(o.value);
      }}
      className="w-full rounded-lg border border-line bg-panel2 px-2.5 py-2 text-sm text-text"
    >
      {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
    </select>
  );
}

/** Up to `max` toggle chips; chosen chips show their series colour swatch. */
export function ChipPicker({ options, chosen, onChange, max, colors, dashedIndex, limit = 12 }: {
  options: { value: string; label: string; n?: number }[]; chosen: string[]; onChange: (v: string[]) => void;
  max: number; colors: string[]; dashedIndex?: number; limit?: number;
}) {
  const [all, setAll] = useState(false);
  const visible = all ? options : options.filter((o, i) => i < limit || chosen.includes(o.value));
  return (
    <div className="flex flex-wrap gap-1.5">
      {visible.map((o) => {
        const i = chosen.indexOf(o.value);
        const toggle = () => onChange(i >= 0 ? chosen.filter((x) => x !== o.value) : chosen.length < max ? [...chosen, o.value] : [...chosen.slice(1), o.value]);
        return (
          <button key={o.value} type="button" onClick={toggle} aria-pressed={i >= 0}
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${i >= 0 ? "border-text/40 text-text" : "border-line text-muted"}`}>
            {i >= 0 && <span className="inline-block h-2 w-3 rounded-sm" style={{ background: colors[i], opacity: i === dashedIndex ? 0.7 : 1 }} />}
            {o.label}{o.n != null && <span className="text-dim">{o.n}</span>}
          </button>
        );
      })}
      {options.length > limit && (
        <button type="button" onClick={() => setAll(!all)} className="rounded-full px-2.5 py-1 text-xs text-gold hover:underline">
          {all ? "Show fewer" : `+${options.length - visible.length} more`}
        </button>
      )}
    </div>
  );
}

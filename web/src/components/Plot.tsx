import { useEffect, useRef } from "react";
import type { Config, Data, Layout, PlotMouseEvent } from "plotly.js";
import { C } from "../lib/theme";

// Plotly is loaded on demand so the page shell and headline numbers appear first on a phone.
type PlotlyLib = typeof import("plotly.js");
let plotlyPromise: Promise<PlotlyLib> | null = null;
export const loadPlotly = () =>
  (plotlyPromise ??= import("plotly.js-cartesian-dist-min").then((m) => (m.default ?? m) as unknown as PlotlyLib));

export const baseLayout = (): Partial<Layout> => ({
  paper_bgcolor: "rgba(0,0,0,0)",
  plot_bgcolor: "rgba(0,0,0,0)",
  font: { family: "Inter, system-ui, sans-serif", color: C.muted, size: 12 },
  margin: { l: 48, r: 12, t: 8, b: 40 },
  hoverlabel: { bgcolor: C.text, bordercolor: C.text, font: { color: "#ffffff", size: 12 } },
  xaxis: { gridcolor: C.grid, linecolor: C.line, zeroline: false, fixedrange: true, automargin: true, tickfont: { color: C.muted } },
  yaxis: { gridcolor: C.grid, linecolor: C.line, zeroline: false, fixedrange: true, automargin: true, tickfont: { color: C.muted } },
  legend: { orientation: "h", x: 0, y: 1.12, font: { color: C.text } },
  dragmode: false,
});

const config: Partial<Config> = { displayModeBar: false, responsive: true, scrollZoom: false };

interface Props {
  data: Data[];
  layout?: Partial<Layout>;
  height?: number;
  onClick?: (e: PlotMouseEvent) => void;
  divRef?: React.MutableRefObject<HTMLDivElement | null>;
  ariaLabel: string;
}

function merge(a: Partial<Layout>, b: Partial<Layout>): Partial<Layout> {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const av = (a as Record<string, unknown>)[k];
    out[k] = v && typeof v === "object" && !Array.isArray(v) && av && typeof av === "object" ? { ...av, ...v } : v;
  }
  return out as Partial<Layout>;
}

export default function Plot({ data, layout = {}, height = 320, onClick, divRef, ariaLabel }: Props) {
  const ref = useRef<HTMLDivElement | null>(null);
  const clickRef = useRef(onClick);
  clickRef.current = onClick;

  useEffect(() => {
    let alive = true;
    loadPlotly().then((Plotly) => {
      if (!alive || !ref.current) return;
      const el = ref.current as HTMLDivElement & { on?: (ev: string, fn: (e: PlotMouseEvent) => void) => void; _bound?: boolean };
      Plotly.react(el, data, merge(baseLayout(), { height, ...layout }), config).then(() => {
        if (!el._bound && el.on) {
          el.on("plotly_click", (e) => clickRef.current?.(e));
          el._bound = true;
        }
      });
    });
    return () => { alive = false; };
  }, [data, layout, height]);

  useEffect(() => {
    const el = ref.current;
    return () => { if (el) loadPlotly().then((P) => P.purge(el)); };
  }, []);

  return (
    <div
      role="img"
      aria-label={ariaLabel}
      style={{ minHeight: height }}
      ref={(el) => { ref.current = el; if (divRef) divRef.current = el; }}
    />
  );
}

export async function downloadPng(el: HTMLDivElement | null, filename: string) {
  if (!el) return;
  const Plotly = await loadPlotly();
  await Plotly.downloadImage(el, { format: "png", filename, width: Math.max(el.clientWidth, 800), height: el.clientHeight + 40, scale: 2 } as never);
}

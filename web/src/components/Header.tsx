import type { Meta } from "../lib/types";
import { fmtDate } from "../lib/format";

export const TABS = [
  { id: "overview", label: "Overview" },
  { id: "demand", label: "Demand" },
  { id: "pricing", label: "Pricing" },
  { id: "compare", label: "vs Cars24" },
  { id: "procurement", label: "Procurement" },
  { id: "logistics", label: "Hubs & ageing" },
  { id: "data", label: "Data" },
  { id: "method", label: "Method" },
] as const;
export type TabId = (typeof TABS)[number]["id"];

export default function Header({ meta, tab, setTab }: { meta: Meta; tab: TabId; setTab: (t: TabId) => void }) {
  return (
    <header className="sticky top-0 z-40 bg-navy text-white shadow-card">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-3 pb-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-base font-semibold tracking-tight text-white sm:text-lg">
              Luxury Stock <span className="text-peach">Intelligence</span>
            </h1>
            <span
              className="rounded border border-[#ffc2cf]/80 bg-[#ffc2cf]/15 px-1.5 py-0.5 text-[10px] font-bold tracking-widest text-[#ffc2cf]"
              title="Every car, price and margin on this dashboard is simulated. Nothing here is a real Spinny or Cars24 figure."
            >
              SIMULATED DATA
            </span>
          </div>
          <p className="text-[11px] leading-snug text-[#d4c8e6]">Concept build for Spinny Max by Tushar Gupta · not affiliated with Spinny or Cars24</p>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-[#d4c8e6]">
          <div className="inline-flex rounded-lg border border-white/20 p-0.5" role="radiogroup" aria-label="Data source">
            <span role="radio" aria-checked="true" className="rounded-md bg-peach/20 px-2 py-1 text-peach">Simulated</span>
            <span
              role="radio"
              aria-checked="false"
              aria-disabled="true"
              tabIndex={0}
              className="cursor-not-allowed rounded-md px-2 py-1 text-[#a493c0]"
              title="Plug in real feed via /scrapers"
            >
              Live
            </span>
          </div>
          <span className="hidden sm:inline">Data as of {fmtDate(meta.snapshot_date)}</span>
        </div>
      </div>
      <nav className="scroll-x mx-auto flex max-w-7xl gap-1 px-3" aria-label="Sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            aria-current={tab === t.id ? "page" : undefined}
            className={`shrink-0 border-b-2 px-3 py-2 text-sm whitespace-nowrap ${
              tab === t.id ? "border-peach font-medium text-white" : "border-transparent text-[#d4c8e6] hover:text-white"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>
    </header>
  );
}

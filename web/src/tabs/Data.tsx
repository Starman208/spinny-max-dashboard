import { useMemo, useState } from "react";
import { useApp } from "../state";
import { applyFilters } from "../lib/filters";
import { grossMargin, netMargin } from "../lib/data";
import { downloadCsv } from "../lib/csv";
import { fmtDate, fmtINR, fmtInt, fmtSignedPct } from "../lib/format";
import { platformColor } from "../lib/theme";
import { Card, Segmented, SmallButton } from "../components/ui";
import { csvRow } from "./Overview";
import type { Row } from "../lib/types";

type StatusChoice = "all" | "sold" | "live";
type SortKey = "id" | "car" | "km" | "listed" | "end" | "days" | "price" | "pi" | "gross";

const PAGE = 50;
const shortHub = (h: string) => h.replace(" (simulated)", "");

/** Full car-level table: every car behind the other tabs, following the global filters. */
export default function Data() {
  const { data, filters, settings } = useApp();
  const snap = data.meta.snapshot_date;
  const hold = { pctPerDay: settings.holdPctPerDay, fixedPerDay: settings.holdFixedPerDay };
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<StatusChoice>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "listed", dir: -1 });
  const [page, setPage] = useState(0);

  // same filtering as every other tab, so the counts here match the Overview numbers
  const filtered = useMemo(() => applyFilters(data.rows, filters), [data.rows, filters]);

  const rows = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const val = (r: Row): number | string => {
      switch (sort.key) {
        case "id": return r.id;
        case "car": return `${r.brand} ${r.model} ${r.year}`;
        case "km": return r.km;
        case "listed": return r.listed;
        case "end": return r.end ?? "";
        case "days": return r.sold ? (r.days ?? 0) : r.ageOnSite;
        case "price": return r.price;
        case "pi": return r.pi;
        case "gross": return grossMargin(r) ?? -Infinity;
      }
    };
    return filtered
      .filter((r) => status === "all" || (status === "sold" ? r.sold : r.live))
      .filter((r) => {
        if (!words.length) return true;
        const hay = `${r.id} ${r.platform} ${r.brand} ${r.model} ${r.variant} ${r.year} ${r.fuel} ${r.city} ${r.hub} ${r.reg} ${r.segment}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      })
      .sort((a, b) => {
        const x = val(a), y = val(b);
        return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
      });
  }, [filtered, q, status, sort]);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const p = Math.min(page, pages - 1);
  const shown = rows.slice(p * PAGE, p * PAGE + PAGE);

  const count = (plat: string, pred: (r: Row) => boolean) => filtered.filter((r) => r.platform === plat && pred(r)).length;
  const spSold = count("Spinny", (r) => r.sold), spLive = count("Spinny", (r) => r.live);
  const c24Del = count("Cars24", (r) => r.sold), c24Live = count("Cars24", (r) => r.live);

  const exportRows = () => rows.map((r) => {
    const g = grossMargin(r);
    const n = netMargin(r, snap, hold);
    return {
      ...csvRow(r),
      price_cuts: r.cuts?.length ?? 0,
      gross_margin: g == null ? null : Math.round(g),
      net_margin: n == null ? null : Math.round(n),
    };
  });

  const setSortKey = (key: SortKey) => {
    setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: key === "car" || key === "id" ? 1 : -1 }));
    setPage(0);
  };
  const Th = ({ k, children, className = "" }: { k?: SortKey; children: string; className?: string }) => (
    <th className={`whitespace-nowrap px-2 py-2 font-medium ${className}`} aria-sort={k && sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
      {k ? (
        <button type="button" onClick={() => setSortKey(k)} className="inline-flex items-center gap-1 hover:text-text">
          {children}<span className="text-[10px] text-dim">{sort.key === k ? (sort.dir === 1 ? "▲" : "▼") : "↕"}</span>
        </button>
      ) : children}
    </th>
  );

  return (
    <div className="space-y-4">
      <Card
        title={`All cars: ${fmtInt(rows.length)} rows`}
        subtitle={<>
          In the current filters: Spinny <b>{fmtInt(spSold)}</b> sold + <b>{fmtInt(spLive)}</b> live · Cars24 <b>{fmtInt(c24Del)}</b> delisted + <b>{fmtInt(c24Live)}</b> live.
          {" "}Sold or delisted between {fmtDate(filters.date[0])} and {fmtDate(filters.date[1])}; live stock as of {fmtDate(snap)}. Tap a column heading to sort.
        </>}
        right={<SmallButton title="Download every row in this view, with all fields" onClick={() => downloadCsv(exportRows(), "all_cars")}>Download CSV ({fmtInt(rows.length)})</SmallButton>}
      >
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            type="search" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }}
            placeholder="Search ID, model, variant, hub, reg…" aria-label="Search cars"
            className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-gold sm:max-w-xs"
          />
          <Segmented<StatusChoice> label="Status" value={status} onChange={(v) => { setStatus(v); setPage(0); }}
            options={[{ value: "all", label: "All" }, { value: "sold", label: "Sold / delisted" }, { value: "live", label: "Live" }]} />
        </div>

        <div className="max-h-[70vh] overflow-auto rounded-lg border border-line/70">
          <table className="tabular w-full min-w-[1100px] text-left text-xs">
            <thead className="sticky top-0 z-10 bg-panel text-muted shadow-[0_1px_0_var(--color-line)]">
              <tr>
                <Th k="car" className="sticky left-0 z-20 bg-panel">Car</Th>
                <Th k="id">ID</Th>
                <Th k="km">Km</Th>
                <Th>Owners · reg</Th>
                <Th>City / hub</Th>
                <Th k="listed">Listed</Th>
                <Th k="end">Sold / delisted</Th>
                <Th k="days">Days</Th>
                <Th k="price">Price</Th>
                <Th k="pi">vs fair</Th>
                <Th>Bought + refurb</Th>
                <Th k="gross">Gross margin</Th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const g = grossMargin(r);
                const isSp = r.platform === "Spinny";
                return (
                  <tr key={r.id} className="border-t border-line align-top">
                    <td className="sticky left-0 min-w-[150px] bg-panel px-2 py-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: platformColor(r.platform) }} title={r.platform} />
                        <span className="font-medium text-text">{r.year} {r.model}</span>
                      </div>
                      <div className="text-dim">{r.variant} · {r.fuel}</div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5">{r.id}<div className="text-dim">{r.platform}</div></td>
                    <td className="px-2 py-1.5">{fmtInt(r.km)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">{r.owners >= 3 ? "3+" : r.owners} · {r.reg}{r.oos && <div className="text-dim">out of state</div>}</td>
                    <td className="px-2 py-1.5">{r.city}<div className="text-dim">{shortHub(r.hub)}</div></td>
                    <td className="whitespace-nowrap px-2 py-1.5">{fmtDate(r.listed)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {r.sold && r.end ? fmtDate(r.end) : <span className="text-dim">{r.status}</span>}
                    </td>
                    <td className="px-2 py-1.5">{r.sold ? r.days : <>{r.ageOnSite}<div className="text-dim">so far</div></>}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {fmtINR(r.sold && isSp && r.salePrice ? r.salePrice : r.price, 2)}
                      <div className="text-dim">{r.sold && isSp ? "sale price" : r.sold ? "last listed" : "listed now"}{r.cuts?.length ? ` · ${r.cuts.length} cut${r.cuts.length > 1 ? "s" : ""}` : ""}</div>
                    </td>
                    <td className={`px-2 py-1.5 ${r.pi > 1.06 ? "text-bad" : r.pi < 0.96 ? "text-good" : ""}`}>{Math.abs(r.pi - 1) < 0.0005 ? "0.0%" : fmtSignedPct(r.pi - 1)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {isSp && r.purchase != null ? <>{fmtINR(r.purchase, 2)}<div className="text-dim">+ {fmtINR(r.refurb ?? 0)}</div></> : <span className="text-dim">not public</span>}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {g != null && r.salePrice ? <>{fmtINR(g)}<div className="text-dim">{((g / r.salePrice) * 100).toFixed(1)}%</div></> : <span className="text-dim">–</span>}
                    </td>
                  </tr>
                );
              })}
              {shown.length === 0 && <tr><td colSpan={12} className="px-2 py-6 text-center text-muted">No cars match. Clear the search or widen the filters.</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>
            Rows {rows.length ? fmtInt(p * PAGE + 1) : 0}–{fmtInt(Math.min(rows.length, p * PAGE + PAGE))} of {fmtInt(rows.length)}
          </span>
          <div className="flex items-center gap-2">
            <SmallButton onClick={() => setPage(0)} title="First page">«</SmallButton>
            <SmallButton onClick={() => setPage(Math.max(0, p - 1))} title="Previous page">‹ Prev</SmallButton>
            <span className="tabular">Page {p + 1} of {pages}</span>
            <SmallButton onClick={() => setPage(Math.min(pages - 1, p + 1))} title="Next page">Next ›</SmallButton>
            <SmallButton onClick={() => setPage(pages - 1)} title="Last page">»</SmallButton>
          </div>
        </div>
      </Card>

      <p className="px-1 text-[11px] leading-relaxed text-dim">
        Every row is simulated. Spinny rows are the internal owned-stock view (purchase, refurb and margins). Cars24 rows are what a competitor can see publicly, so
        purchase and margin are not available, and "delisted" is used as a proxy for sold. "vs fair" compares the listed price with the fair-price model
        (red = more than 6% above fair, green = more than 4% below). The CSV also includes the model fair price, price index, number of price cuts and net margin
        (after holding cost at the current settings).
      </p>
    </div>
  );
}

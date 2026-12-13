// Indian number formats: ₹ lakh / crore, 1,00,000 grouping.
const inGroup = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export const fmtInt = (n: number) => inGroup.format(Math.round(n));

/** ₹ amount as lakh or crore: 2590000 -> "₹25.9 L", 13200000 -> "₹1.32 Cr" */
export function fmtINR(n: number | null | undefined, digits = 1): string {
  if (n == null || !isFinite(n)) return "–";
  const sign = n < 0 ? "−" : "";
  const a = Math.abs(n);
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(digits)} L`;
  if (a >= 1e3) return `${sign}₹${(a / 1e3).toFixed(0)}k`;
  return `${sign}₹${a.toFixed(0)}`;
}

export const fmtLakh = (n: number) => `${(n / 1e5).toFixed(1)} L`;
export const fmtKm = (n: number) => `${inGroup.format(Math.round(n))} km`;
export const fmtKmShort = (n: number) => (n >= 1e5 ? `${(n / 1e5).toFixed(n % 1e5 ? 1 : 0)} lakh` : `${Math.round(n / 1000)}k`);
export const fmtPct = (x: number | null | undefined, digits = 1) =>
  x == null || !isFinite(x) ? "–" : `${(x * 100).toFixed(digits)}%`;
export const fmtSignedPct = (x: number | null | undefined, digits = 1) =>
  x == null || !isFinite(x) ? "–" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(digits)}%`;
export const fmtDays = (d: number | null | undefined) => (d == null || !isFinite(d) ? "–" : `${Math.round(d)} days`);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const fmtMonth = (ym: string) => `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(2, 4)}`;
export const fmtDate = (d: string) => `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;

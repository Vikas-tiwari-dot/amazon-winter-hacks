// Indian number format (1,23,456) and IST dates (DD MMM YYYY) everywhere.
export function inr(value, { symbol = true, decimals = 2 } = {}) {
  const n = Number(value ?? 0);
  const s = new Intl.NumberFormat('en-IN', { maximumFractionDigits: decimals }).format(Number.isFinite(n) ? n : 0);
  return symbol ? `₹${s}` : s;
}
export const qty = (v) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(Number(v ?? 0));
export const fmtDate = (d) => (d ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(d)) : '');
export const fmtTime = (d) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).format(new Date(d));
export const fmtDateTime = (d) => `${fmtDate(d)}, ${fmtTime(d)}`;
// "YYYY-MM-DD" of the IST calendar day (for <input type="date">)
export const istYmd = (d = new Date()) => new Date(new Date(d).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
export const daysAgoYmd = (n) => istYmd(new Date(Date.now() - n * 86_400_000));
export const ymdToIso = (ymd) => (ymd ? new Date(`${ymd}T12:00:00+05:30`).toISOString() : undefined);
// Amounts above this need a second confirmation (default; the server uses the saved setting).
export const DEFAULT_THRESHOLD = 10000;

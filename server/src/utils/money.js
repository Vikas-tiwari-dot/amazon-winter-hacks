import Decimal from 'decimal.js';

// All money / quantity math goes through Decimal. Never use floating point on money.
export const D = (v) => new Decimal(v === null || v === undefined ? 0 : v.toString());
export const MAX_AMOUNT = D(10_000_000); // sanity limit: Rs 1 crore per entry
export const MAX_QTY = D(100_000);

export function toNum(v) {
  return v === null || v === undefined ? 0 : D(v).toNumber();
}

// Indian digit grouping: 123456 -> "1,23,456"
export function inr(v, { symbol = true } = {}) {
  const n = toNum(v);
  const s = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n);
  return symbol ? `₹${s}` : s;
}

export function fmtQty(v) {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(toNum(v));
}

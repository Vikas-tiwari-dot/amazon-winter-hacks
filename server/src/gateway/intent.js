// Action intent: the exact thing the user approves. Canonical bytes -> HMAC. Execution runs ONLY from these bytes (B1).
// The hashed envelope contains no timestamps, ids of the approval row, TTL or idempotency key (B2): identical intent
// => identical hash, so retries compare equal and any edit changes the hash.
import { canonicalize } from '../utils/canonical.js';
import { approvalKeys, hmacHex, safeEqualHex } from '../utils/keyring.js';

export const INTENT_VERSION = '1'; // string: intents contain no JSON numbers
const DOMAIN = 'sarathi.approval.v1\0';
const MONEY_KEYS = new Set(['amount', 'purchasePrice', 'sellingPrice']);
const QTY_KEYS = new Set(['quantity', 'newQuantity', 'lowStockThreshold']);

// Exact fixed-point formatting without floating point. Rounds half up at `dp`.
export function fixedDecimal(v, dp) {
  const s = (typeof v === 'object' && v !== null && typeof v.toString === 'function' ? v.toString() : String(v)).trim();
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) throw new TypeError(`not a decimal: ${s}`);
  const neg = m[1] === '-';
  const intPart = m[2] || '0';
  let frac = m[3] || '';
  let roundUp = false;
  if (frac.length > dp) { roundUp = frac.charCodeAt(dp) >= 53; frac = frac.slice(0, dp); }
  frac = frac.padEnd(dp, '0');
  let units = BigInt(intPart + frac);
  if (roundUp) units += 1n;
  const str = units.toString().padStart(dp + 1, '0');
  const out = dp === 0 ? str : `${str.slice(0, -dp)}.${str.slice(-dp)}`;
  return neg && units !== 0n ? `-${out}` : out;
}

// Convert request/payload values into canonical-safe values (no numbers, no undefined, no Date).
export function normalizeParams(raw) {
  const walk = (v, key) => {
    if (v === undefined) return undefined;
    if (v === null) return null;
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'bigint') return v.toString();
    if (typeof v === 'number' || (typeof v === 'object' && !Array.isArray(v) && typeof v.toFixed === 'function' && !(Object.getPrototypeOf(v) === Object.prototype))) {
      if (MONEY_KEYS.has(key)) return fixedDecimal(v, 2);
      if (QTY_KEYS.has(key)) return fixedDecimal(v, 3);
      if (typeof v === 'number' && !Number.isFinite(v)) throw new TypeError(`non-finite number for ${key}`);
      return String(v);
    }
    if (typeof v === 'string') {
      const t = v.trim().normalize('NFC');
      if (MONEY_KEYS.has(key) && /^[+-]?\d*\.?\d+$/.test(t)) return fixedDecimal(t, 2);
      if (QTY_KEYS.has(key) && /^[+-]?\d*\.?\d+$/.test(t)) return fixedDecimal(t, 3);
      return t;
    }
    if (typeof v === 'boolean') return v;
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (typeof v === 'object') {
      const out = {};
      for (const [k, x] of Object.entries(v)) { const n = walk(x, k); if (n !== undefined) out[k] = n; }
      return out;
    }
    throw new TypeError(`unsupported value for ${key}`);
  };
  return walk(raw, '');
}

export function buildEnvelope({ businessId, userId, operation, params }) {
  if (!businessId || !userId || !operation) throw new TypeError('businessId, userId and operation are required');
  return { v: INTENT_VERSION, businessId, userId, operation, params: normalizeParams(params || {}) };
}

export function sealEnvelope(envelope, keys = approvalKeys) {
  const canonical = canonicalize(envelope); // numbers are rejected here
  return { canonical, hash: hmacHex(keys.current, DOMAIN + canonical), kid: keys.currentKid };
}

export function verifySeal(canonical, hash, kid, keys = approvalKeys) {
  const key = keys.byKid.get(kid);
  if (!key || typeof canonical !== 'string') return false;
  return safeEqualHex(hmacHex(key, DOMAIN + canonical), hash);
}

// The only way execution code obtains parameters: parse the bytes that were verified.
export const openEnvelope = (canonical) => JSON.parse(canonical);

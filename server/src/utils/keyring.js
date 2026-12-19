// Key rings for HMAC. Format: "kid:secret,kid:secret" (first = current) or a single secret (kid "k1").
// Keys never leave the server and are never logged. Retired audit keys MUST stay in the ring: old rows need them.
import crypto from 'node:crypto';
import { env } from '../config/env.js';

export function parseKeyring(multi, single, devFallback) {
  const isMulti = Boolean(multi && multi.trim());
  const raw = (isMulti ? multi : single || '').trim();
  const entries = [];
  if (raw && isMulti) {
    raw.split(',').map((x) => x.trim()).filter(Boolean).forEach((item, i) => {
      const idx = item.indexOf(':');
      if (idx > 0) entries.push([item.slice(0, idx), item.slice(idx + 1)]);
      else entries.push([`k${i + 1}`, item]);
    });
  } else if (raw) entries.push(['k1', raw]); // a single secret may itself contain ':' characters
  else if (devFallback) entries.push(['dev', devFallback]);
  if (!entries.length) throw new Error('no HMAC key configured');
  const byKid = new Map(entries.map(([kid, secret]) => [kid, Buffer.from(secret, 'utf8')]));
  return { currentKid: entries[0][0], current: byKid.get(entries[0][0]), byKid };
}

// Non-production fallback is derived from the JWT secret so dev/test work with zero setup. Production boot
// refuses a missing key (see config/env.js), so this branch can never serve production traffic.
const devKey = (label) => crypto.createHash('sha256').update(`dev-only-${label}-${env.JWT_ACCESS_SECRET}`).digest('hex');
const devAllowed = !env.isProd || env.ALLOW_DEV_KEYS === 'true';

export const approvalKeys = parseKeyring(env.APPROVAL_HMAC_KEYS, env.APPROVAL_HMAC_SECRET, devAllowed ? devKey('approval') : null);
export const auditKeys = parseKeyring(env.AUDIT_HMAC_KEYS, env.AUDIT_HMAC_SECRET, devAllowed ? devKey('audit') : null);

export const hmacHex = (key, text) => crypto.createHmac('sha256', key).update(text, 'utf8').digest('hex');
export const safeEqualHex = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
};

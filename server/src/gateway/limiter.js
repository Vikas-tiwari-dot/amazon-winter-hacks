// Per-business in-process cap on concurrent guarded writes. Protects the shared DB pool: one busy tenant cannot
// make every other tenant wait for a connection (H1). Excess requests fail fast with a retryable 429.
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';

const inflight = new Map();
export function acquire(businessId, max = env.MAX_INFLIGHT_WRITES_PER_BUSINESS) {
  const n = inflight.get(businessId) || 0;
  if (n >= max) throw new AppError(429, 'BUSY_RETRY', 'Bahut saari requests ek saath aa rahi hain. Thodi der baad dobara try karein.');
  inflight.set(businessId, n + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const m = (inflight.get(businessId) || 1) - 1;
    if (m <= 0) inflight.delete(businessId); else inflight.set(businessId, m);
  };
}
export const _inflightFor = (businessId) => inflight.get(businessId) || 0;

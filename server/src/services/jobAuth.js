// HMAC authentication for /internal/jobs/run (called by the AWS worker Lambda). Signature = HMAC-SHA256(secret, `${ts}.${rawBody}`).
// The timestamp bounds replay; the job itself is idempotent (JobRun key + notification dedupe keys), so a replay inside the
// window is harmless.
import crypto from 'node:crypto';

export const signJob = (secret, timestamp, rawBody) => crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');

export function verifyJobRequest({ secret, timestamp, signature, rawBody, now = Date.now(), toleranceMs = 5 * 60_000 }) {
  if (!secret) return { ok: false, reason: 'NO_SECRET_CONFIGURED' };
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return { ok: false, reason: 'BAD_TIMESTAMP' };
  if (Math.abs(now - ts) > toleranceMs) return { ok: false, reason: 'STALE_TIMESTAMP' };
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) return { ok: false, reason: 'BAD_SIGNATURE' };
  const want = signJob(secret, timestamp, rawBody);
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(signature)) ? { ok: true } : { ok: false, reason: 'BAD_SIGNATURE' };
}

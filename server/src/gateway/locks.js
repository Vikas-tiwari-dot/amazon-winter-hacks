// Per-business serialisation. All guarded writes, kill-switch checks and audit-chain appends for one business take this
// transaction-scoped advisory lock FIRST (single lock order: business lock -> global flag -> Business row -> entity rows).
import { AppError } from '../middleware/errorHandler.js';

const held = new WeakSet();

export async function lockBusiness(tx, businessId) {
  if (held.has(tx)) return;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${businessId}::text, 0))`;
  held.add(tx);
}

// Marks this transaction as the Safe Write Gateway (read by the DB guard triggers), bounds lock waits, takes the lock.
export async function beginGuarded(tx, businessId, lockTimeoutMs) {
  await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = ${Number(lockTimeoutMs) | 0}`);
  await lockBusiness(tx, businessId);
  await tx.$executeRaw`SELECT set_config('sarathi.gw', '1', true)`;
}

export function mapDbError(e) {
  if (e instanceof AppError) return e;
  const text = `${e?.code || ''} ${e?.meta?.code || ''} ${e?.message || ''}`;
  if (/55P03|lock timeout|canceling statement due to lock timeout/i.test(text)) {
    return new AppError(503, 'BUSY_RETRY', 'System thoda busy hai. Kuch second baad dobara try karein.');
  }
  if (e?.code === 'P2028' || /Transaction API error|transaction already closed/i.test(text)) {
    return new AppError(503, 'BUSY_RETRY', 'Request time out ho gayi. Dobara try karein (kuch save nahi hua).');
  }
  return e;
}

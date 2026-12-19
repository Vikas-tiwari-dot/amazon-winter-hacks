// Guarded transaction: the single doorway for every mutation of financial/inventory/master/admin data.
// Order: concurrency cap -> BEGIN -> lock_timeout + business advisory lock + gateway marker -> kill switch -> fn(tx) -> COMMIT.
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { acquire } from './limiter.js';
import { beginGuarded, mapDbError } from './locks.js';
import { assertWritesEnabled } from './killswitch.js';

export async function guardedTx(ctx, { allowWhenDisabled = false, timeout = 15_000 } = {}, fn) {
  const release = acquire(ctx.businessId);
  try {
    return await prisma.$transaction(async (tx) => {
      await beginGuarded(tx, ctx.businessId, env.LOCK_TIMEOUT_MS);
      if (!allowWhenDisabled) await assertWritesEnabled(tx, ctx.businessId);
      return fn(tx);
    }, { timeout, maxWait: 5000 });
  } catch (e) {
    throw mapDbError(e);
  } finally {
    release();
  }
}

// DB clock (single source of time for expiry decisions).
export async function dbNow(client = prisma) {
  const rows = await client.$queryRaw`SELECT (now() AT TIME ZONE 'UTC') AS "now"`;
  return rows[0].now instanceof Date ? rows[0].now : new Date(rows[0].now);
}

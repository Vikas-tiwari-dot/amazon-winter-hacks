// Idempotency for NON-ledger mutations (members, master data, categories, demo data). Ledger/inventory operations use the
// PendingAction row itself (see services/pending.js). Scope = (business, user, key). Same key + different request => 422.
import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { AppError, badRequest } from '../middleware/errorHandler.js';
import { canonicalize } from '../utils/canonical.js';

export const KEY_RE = /^[A-Za-z0-9_.:-]{8,80}$/;
const TTL_MS = 24 * 3600_000;
const STALE_IN_PROGRESS_MS = 60_000;

export const requestHashOf = (scope, body) => crypto.createHash('sha256').update(canonicalize({ scope, body: body ?? null }, { allowNumbers: true })).digest('hex');

export async function runIdempotent(ctx, { scope, key, body, status = 200 }, run) {
  if (!key) {
    if (env.IDEMPOTENCY_MODE === 'enforce') throw badRequest('Idempotency-Key header zaroori hai.', 'IDEMPOTENCY_KEY_REQUIRED');
    if (env.IDEMPOTENCY_MODE === 'log') logger.warn({ scope }, 'mutation without Idempotency-Key (IDEMPOTENCY_MODE=log)');
    return { data: await run(), status, replay: false };
  }
  if (!KEY_RE.test(key)) throw badRequest('Idempotency-Key sahi nahi hai.', 'IDEMPOTENCY_KEY_INVALID');
  const requestHash = requestHashOf(scope, body);
  const where = { businessId_userId_key: { businessId: ctx.businessId, userId: ctx.userId, key } };
  let claimed = false;
  for (let attempt = 0; attempt < 2 && !claimed; attempt++) {
    try {
      await prisma.idempotencyKey.create({ data: { businessId: ctx.businessId, userId: ctx.userId, key, scope, requestHash, expiresAt: new Date(Date.now() + TTL_MS) } });
      claimed = true;
    } catch (e) {
      if (e?.code !== 'P2002') throw e;
      const ex = await prisma.idempotencyKey.findUnique({ where });
      if (!ex) continue;
      if (ex.requestHash !== requestHash || ex.scope !== scope) throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'Ye idempotency key pehle kisi aur request ke liye use ho chuki hai.');
      if (ex.status === 'COMPLETED') return { data: ex.responseBody, status: ex.responseStatus ?? status, replay: true };
      if (Date.now() - ex.createdAt.getTime() > STALE_IN_PROGRESS_MS) { await prisma.idempotencyKey.deleteMany({ where: { id: ex.id, status: 'IN_PROGRESS' } }); continue; }
      throw new AppError(409, 'REQUEST_IN_PROGRESS', 'Ye request abhi process ho rahi hai. Thodi der baad dobara try karein.');
    }
  }
  if (!claimed) throw new AppError(409, 'REQUEST_IN_PROGRESS', 'Ye request abhi process ho rahi hai. Thodi der baad dobara try karein.');
  if (Math.random() < 0.01) prisma.idempotencyKey.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {}); // opportunistic purge
  try {
    const data = await run();
    await prisma.idempotencyKey.updateMany({ where: { businessId: ctx.businessId, userId: ctx.userId, key }, data: { status: 'COMPLETED', responseStatus: status, responseBody: JSON.parse(JSON.stringify(data ?? {})) } });
    return { data, status, replay: false };
  } catch (e) {
    // a failed request is not cached: the same key may be retried
    await prisma.idempotencyKey.deleteMany({ where: { businessId: ctx.businessId, userId: ctx.userId, key, status: 'IN_PROGRESS' } }).catch(() => {});
    throw e;
  }
}

import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { logger } from '../utils/logger.js';
import { lockBusiness } from '../gateway/locks.js';
import { appendChained } from './auditChain.js';

const plain = (v) => (v === undefined || v === null ? undefined : JSON.parse(JSON.stringify(v)));

// Every create / update / delete / undo goes through here (inside the same DB transaction as the write).
// Appends to the per-business HMAC chain. AUDIT_CHAIN_MODE: off = legacy row only; log = chain when initialised,
// otherwise legacy row + warning; enforce = fail closed (503) if the chain was not initialised for the business.
export async function audit(tx, ctx, { entity, entityId, action, before, after }) {
  const rec = {
    businessId: ctx.businessId, userId: ctx.userId ?? null, actorRole: ctx.role ?? null, entity, entityId, action,
    before: plain(before), after: plain(after), source: ctx.source || 'MANUAL', requestId: ctx.requestId ?? null,
  };
  if (env.AUDIT_CHAIN_MODE !== 'off') {
    await lockBusiness(tx, ctx.businessId); // idempotent per transaction; serialises chain appends
    const head = await tx.auditChainHead.findUnique({ where: { businessId: ctx.businessId } });
    if (head) return appendChained(tx, head, rec);
    if (env.AUDIT_CHAIN_MODE === 'enforce') {
      throw new AppError(503, 'AUDIT_NOT_INITIALIZED', 'Audit trail abhi shuru nahi hua, isliye kuch save nahi kiya. Support se sampark karein.');
    }
    logger.warn({ businessId: ctx.businessId }, 'audit chain not initialised; wrote legacy audit row');
  }
  await tx.auditLog.create({
    data: { businessId: rec.businessId, userId: rec.userId, entity, entityId, action, before: rec.before, after: rec.after, source: rec.source, actorRole: rec.actorRole, requestId: rec.requestId },
  });
}

export async function listAudit(businessId, { page = 1, pageSize = 50, entity }) {
  const where = { businessId, NOT: { entity: 'AuditChain' }, ...(entity ? { entity } : {}) }; // chain genesis is internal
  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.auditLog.count({ where }),
  ]);
  return { items, total, page, pageSize };
}

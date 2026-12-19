// Business kill switch, security status, audit verification, and account soft-delete (no financial record is ever hard-deleted).
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { conflict } from '../middleware/errorHandler.js';
import { guardedTx } from '../gateway/core.js';
import { GLOBAL_FLAG } from '../gateway/killswitch.js';
import { audit } from './audit.js';
import { recordSecurityEvent } from './securityEvents.js';
import { verifyChain, checkpointOf } from './auditChain.js';
import { verifyPasswordOrThrow } from './auth.js';

export async function securityStatus(businessId) {
  const [b, sys, head] = await Promise.all([
    prisma.business.findUnique({ where: { id: businessId }, select: { writesEnabled: true, status: true, deletionRequestedAt: true } }),
    prisma.systemFlag.findUnique({ where: { key: GLOBAL_FLAG } }),
    prisma.auditChainHead.findUnique({ where: { businessId } }),
  ]);
  return {
    writesEnabled: b.writesEnabled, status: b.status, deletionRequestedAt: b.deletionRequestedAt,
    systemWritesEnabled: sys ? sys.value : false, // a missing flag row means writes are blocked (fail closed)
    auditChain: head ? { initialised: true, lastSeq: String(head.lastSeq) } : { initialised: false },
    deletionGraceDays: env.DELETION_GRACE_DAYS,
  };
}

export async function setWritesEnabled(ctx, enabled) {
  const out = await guardedTx(ctx, { allowWhenDisabled: true }, async (tx) => {
    const b = await tx.business.findUnique({ where: { id: ctx.businessId } });
    if (enabled && b.status === 'PENDING_DELETION') throw conflict('Account delete ke liye pending hai. Pehle deletion cancel karein.', 'PENDING_DELETION');
    if (b.writesEnabled === enabled) return { writesEnabled: enabled, changed: false };
    await tx.business.update({ where: { id: ctx.businessId }, data: { writesEnabled: enabled } });
    await audit(tx, ctx, { entity: 'Business', entityId: ctx.businessId, action: 'KILL_SWITCH', before: { writesEnabled: b.writesEnabled }, after: { writesEnabled: enabled } });
    return { writesEnabled: enabled, changed: true };
  });
  if (out.changed) await recordSecurityEvent({ businessId: ctx.businessId, userId: ctx.userId, type: 'KILL_SWITCH', severity: 'WARN', details: { writesEnabled: enabled }, requestId: ctx.requestId });
  return out;
}

export const verifyAudit = (businessId, batch) => verifyChain(prisma, businessId, { batch });
export const auditCheckpoint = (businessId) => checkpointOf(prisma, businessId);
export const listSecurityEvents = (businessId, take = 50) => prisma.securityEvent.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, take });

// Soft delete: writes are blocked immediately and the owner has a grace period to cancel. NOTHING is hard-deleted here; any
// purge is a separate, manual, support-run step after legal review (see docs/RECOVERY_RUNBOOK.md).
export async function requestAccountDeletion(ctx, password) {
  await verifyPasswordOrThrow(ctx.userId, password);
  const out = await guardedTx(ctx, { allowWhenDisabled: true }, async (tx) => {
    const b = await tx.business.findUnique({ where: { id: ctx.businessId } });
    if (b.status === 'PENDING_DELETION') return { already: true, deletionRequestedAt: b.deletionRequestedAt };
    const now = new Date();
    await tx.business.update({ where: { id: ctx.businessId }, data: { status: 'PENDING_DELETION', writesEnabled: false, deletionRequestedAt: now } });
    await audit(tx, ctx, { entity: 'Business', entityId: ctx.businessId, action: 'DELETION_REQUESTED', before: { status: b.status, writesEnabled: b.writesEnabled }, after: { status: 'PENDING_DELETION', writesEnabled: false } });
    return { already: false, deletionRequestedAt: now };
  });
  if (!out.already) await recordSecurityEvent({ businessId: ctx.businessId, userId: ctx.userId, type: 'DELETION_REQUESTED', severity: 'WARN', requestId: ctx.requestId });
  const purgeAfter = new Date(new Date(out.deletionRequestedAt).getTime() + env.DELETION_GRACE_DAYS * 86400_000);
  return { deleted: false, pendingDeletion: true, deletionRequestedAt: out.deletionRequestedAt, purgeEarliest: purgeAfter, graceDays: env.DELETION_GRACE_DAYS, message: 'Account delete ke liye mark ho gaya hai. Is dauran entries band rahengi. Grace period mein aap cancel kar sakte hain.' };
}

export async function cancelAccountDeletion(ctx, password) {
  await verifyPasswordOrThrow(ctx.userId, password);
  return guardedTx(ctx, { allowWhenDisabled: true }, async (tx) => {
    const b = await tx.business.findUnique({ where: { id: ctx.businessId } });
    if (b.status !== 'PENDING_DELETION') throw conflict('Deletion pending nahi hai.', 'NOT_PENDING_DELETION');
    await tx.business.update({ where: { id: ctx.businessId }, data: { status: 'ACTIVE', deletionRequestedAt: null } });
    await audit(tx, ctx, { entity: 'Business', entityId: ctx.businessId, action: 'DELETION_CANCELLED', before: { status: 'PENDING_DELETION' }, after: { status: 'ACTIVE', writesEnabled: b.writesEnabled } });
    return { status: 'ACTIVE', writesEnabled: b.writesEnabled, message: 'Deletion cancel ho gaya. Entries abhi band hain; owner "Safety" se unhe dobara chalu kar sakte hain.' };
  });
}

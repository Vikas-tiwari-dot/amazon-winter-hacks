// Staff / membership management. Roles live in BusinessMembership. Every change is serialised by the business lock,
// audited in the chain, and revokes the affected person's sessions.
import bcrypt from 'bcryptjs';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { conflict, notFound, forbidden } from '../middleware/errorHandler.js';
import { guardedTx } from '../gateway/core.js';
import { audit } from './audit.js';
import { recordSecurityEvent } from './securityEvents.js';

const COST = env.isTest ? 4 : 12;
const view = (m) => ({ id: m.id, userId: m.userId, role: m.role, status: m.status, createdAt: m.createdAt, user: m.user ? { id: m.user.id, email: m.user.email, name: m.user.name, mustChangePassword: m.user.mustChangePassword } : undefined });

export async function listMembers(businessId) {
  const rows = await prisma.businessMembership.findMany({ where: { businessId }, include: { user: true }, orderBy: { createdAt: 'asc' } });
  return rows.map(view);
}

export async function createMember(ctx, { email, name, role, password }) {
  email = email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(password, COST);
  return guardedTx(ctx, { allowWhenDisabled: true }, async (tx) => {
    if (await tx.user.findUnique({ where: { email } })) throw conflict('Is email se account pehle se hai.', 'EMAIL_EXISTS');
    const user = await tx.user.create({ data: { businessId: ctx.businessId, email, name, passwordHash, mustChangePassword: true } });
    const m = await tx.businessMembership.create({ data: { userId: user.id, businessId: ctx.businessId, role, status: 'ACTIVE', createdById: ctx.userId }, include: { user: true } });
    await audit(tx, ctx, { entity: 'Membership', entityId: m.id, action: 'CREATE', after: { userId: user.id, email, role } });
    return view(m);
  });
}

export async function updateMember(ctx, membershipId, patch) {
  const out = await guardedTx(ctx, { allowWhenDisabled: true }, async (tx) => {
    const m = await tx.businessMembership.findFirst({ where: { id: membershipId, businessId: ctx.businessId }, include: { user: true } });
    if (!m) throw notFound('Member nahi mila.', 'MEMBER_NOT_FOUND');
    const nextRole = patch.role ?? m.role;
    const nextStatus = patch.status ?? m.status;
    if (m.userId === ctx.userId && (nextRole !== m.role || nextStatus !== 'ACTIVE')) throw forbidden('Aap apna khud ka role ya status nahi badal sakte.', 'SELF_CHANGE');
    if (m.role === 'OWNER' && m.status === 'ACTIVE' && (nextRole !== 'OWNER' || nextStatus !== 'ACTIVE')) {
      const others = await tx.businessMembership.count({ where: { businessId: ctx.businessId, role: 'OWNER', status: 'ACTIVE', NOT: { id: m.id } } });
      if (others < 1) throw conflict('Business mein kam se kam ek active owner zaroori hai.', 'LAST_OWNER');
    }
    const updated = await tx.businessMembership.update({ where: { id: m.id }, data: { role: nextRole, status: nextStatus }, include: { user: true } });
    if (nextRole !== m.role || nextStatus !== m.status) {
      await tx.refreshToken.updateMany({ where: { userId: m.userId, revokedAt: null }, data: { revokedAt: new Date() } }); // sign them out everywhere
    }
    await audit(tx, ctx, { entity: 'Membership', entityId: m.id, action: 'UPDATE', before: { role: m.role, status: m.status }, after: { role: nextRole, status: nextStatus } });
    return { view: view(updated), changed: nextRole !== m.role || nextStatus !== m.status, from: { role: m.role, status: m.status }, to: { role: nextRole, status: nextStatus } };
  });
  if (out.changed) await recordSecurityEvent({ businessId: ctx.businessId, userId: ctx.userId, type: 'MEMBERSHIP_CHANGED', details: { membershipId, from: out.from, to: out.to }, requestId: ctx.requestId });
  return out.view;
}

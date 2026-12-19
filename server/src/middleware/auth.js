import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { logger } from '../utils/logger.js';
import { unauthorized, forbidden } from './errorHandler.js';
import { can } from '../gateway/permissions.js';
import { recordSecurityEvent } from '../services/securityEvents.js';

// 1) verify the signed token, 2) resolve the caller's role FROM THE DATABASE on every request (never from the token),
// so suspending/removing a member takes effect immediately even though their JWT is still valid.
export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next(unauthorized('Login zaroori hai.', 'NO_TOKEN'));
  let payload;
  try {
    payload = jwt.verify(token, env.JWT_ACCESS_SECRET);
  } catch (e) {
    return next(unauthorized(e.name === 'TokenExpiredError' ? 'Session expire ho gaya. Dobara login karein.' : 'Invalid token.', e.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN'));
  }
  try {
    // businessId comes ONLY from the signed token, never from client input.
    const m = await prisma.businessMembership.findUnique({ where: { userId_businessId: { userId: payload.sub, businessId: payload.bid } } });
    let role = m?.status === 'ACTIVE' ? m.role : null;
    if (!m && env.RBAC_MODE === 'log') {
      // rollout fallback for users created by older code before the membership backfill: treat as owner, and say so
      const u = await prisma.user.findFirst({ where: { id: payload.sub, businessId: payload.bid }, select: { id: true } });
      if (u) { role = 'OWNER'; logger.warn({ userId: payload.sub }, 'RBAC_MODE=log: legacy user without membership treated as OWNER'); }
    }
    if (!role) return next(forbidden('Aapka access is business par band hai.', m ? 'MEMBERSHIP_INACTIVE' : 'NO_MEMBERSHIP'));
    req.auth = { userId: payload.sub, businessId: payload.bid, role, membershipId: m?.id ?? null };
    return next();
  } catch (e) {
    return next(e);
  }
}

// Deny by default. Every private route declares exactly one permission; tests assert there are no undeclared routes.
export function requirePermission(code) {
  const mw = (req, res, next) => {
    if (can(req.auth?.role, code)) return next();
    recordSecurityEvent({ businessId: req.auth?.businessId, userId: req.auth?.userId, type: 'PERMISSION_DENIED', details: { permission: code, role: req.auth?.role, method: req.method }, requestId: req.id });
    return next(forbidden('Aapko ye karne ki permission nahi hai.', 'FORBIDDEN_ROLE'));
  };
  mw.permission = code;
  return mw;
}

// For routes whose exact permission depends on the body/type (checked precisely again inside the handler/gateway).
export function requireAnyPermission(codes) {
  const mw = (req, res, next) => {
    if (codes.some((c) => can(req.auth?.role, c))) return next();
    recordSecurityEvent({ businessId: req.auth?.businessId, userId: req.auth?.userId, type: 'PERMISSION_DENIED', details: { permission: codes.join('|'), role: req.auth?.role, method: req.method }, requestId: req.id });
    return next(forbidden('Aapko ye karne ki permission nahi hai.', 'FORBIDDEN_ROLE'));
  };
  mw.permission = codes.join('|');
  return mw;
}

export function assertPermission(req, code) {
  if (!can(req.auth?.role, code)) throw forbidden('Aapko ye karne ki permission nahi hai.', 'FORBIDDEN_ROLE');
}

export const ctxOf = (req, source = 'MANUAL') => ({
  businessId: req.auth.businessId,
  userId: req.auth.userId,
  role: req.auth.role,
  source,
  requestId: req.id ? String(req.id) : undefined,
});

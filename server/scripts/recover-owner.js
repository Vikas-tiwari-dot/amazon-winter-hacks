// SUPPORT-RUN owner recovery (see docs/RECOVERY_RUNBOOK.md). The support person MUST have verified the requester's identity
// out of band first. The new password is read from the environment so it never appears in shell history or logs.
// Usage: RECOVER_PASSWORD='<new temp password, >= 12 chars>' node scripts/recover-owner.js --email=owner@example.com --reason="ticket #123"
// Effects: sets the password, forces a password change at next login, re-activates the OWNER membership, revokes all sessions,
// and writes an audit record + SecurityEvent. It never touches financial records.
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { prisma } from '../src/config/prisma.js';
import { guardedTx } from '../src/gateway/core.js';
import { audit } from '../src/services/audit.js';
import { recordSecurityEvent } from '../src/services/securityEvents.js';

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const email = arg('email')?.trim().toLowerCase();
const reason = arg('reason');
const pw = process.env.RECOVER_PASSWORD;
if (!email || !reason || !pw || pw.length < 12) { console.error('need --email, --reason and RECOVER_PASSWORD (>= 12 chars)'); process.exit(2); }
const user = await prisma.user.findUnique({ where: { email } });
if (!user) { console.error('no such user'); process.exit(1); }
const hash = await bcrypt.hash(pw, 12);
const ctx = { businessId: user.businessId, userId: null, role: null, source: 'SYSTEM' };
await guardedTx(ctx, { allowWhenDisabled: true }, async (tx) => {
  await tx.user.update({ where: { id: user.id }, data: { passwordHash: hash, mustChangePassword: true, failedLogins: 0, lockedUntil: null } });
  await tx.businessMembership.upsert({
    where: { userId_businessId: { userId: user.id, businessId: user.businessId } },
    create: { userId: user.id, businessId: user.businessId, role: 'OWNER', status: 'ACTIVE' }, update: { role: 'OWNER', status: 'ACTIVE' },
  });
  await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(tx, ctx, { entity: 'User', entityId: user.id, action: 'OWNER_RECOVERY', after: { reason, membership: 'OWNER/ACTIVE', mustChangePassword: true } });
});
await recordSecurityEvent({ businessId: user.businessId, userId: user.id, type: 'OWNER_RECOVERY', severity: 'WARN', details: { reason } });
console.log(`recovered ${email}; they must change the temporary password at next login`);
await prisma.$disconnect();

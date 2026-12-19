// Startup initialisation of the system-level kill-switch flag.
// Production: the row is created by migration 20261206120000_p0_safety. If it is missing there, we do NOT invent it:
// the gateway fails closed (all writes blocked) and we log loudly so the operator fixes it deliberately.
// Development/test: create it so a fresh database works out of the box. Never overwrites an existing value.
import { prisma } from './prisma.js';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

export async function ensureSystemFlags() {
  try {
    const row = await prisma.systemFlag.findUnique({ where: { key: 'global_writes_enabled' } });
    if (row) return;
    if (env.isProd && env.ALLOW_DEV_KEYS !== 'true') {
      logger.error('SystemFlag global_writes_enabled is missing: ALL WRITES ARE BLOCKED until the operator inserts it (see docs/RECOVERY_RUNBOOK.md).');
      return;
    }
    await prisma.systemFlag.create({ data: { key: 'global_writes_enabled', value: true } });
  } catch (err) {
    logger.error({ err: err?.code || err?.message }, 'could not verify SystemFlag');
  }
}

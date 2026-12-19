// Non-chained, append-only security log for rejections/blocks (H5). Uses the shared client on purpose (NOT the caller's
// transaction) so an event survives the rollback of the write it describes. Never throws; never stores secrets/transcripts.
import { prisma } from '../config/prisma.js';
import { logger } from '../utils/logger.js';

export async function recordSecurityEvent({ businessId = null, userId = null, type, severity = 'INFO', details = null, requestId = null }) {
  try {
    await prisma.securityEvent.create({ data: { businessId, userId, type, severity, details: details ?? undefined, requestId } }); // Prisma rejects a plain null for a Json column
  } catch (err) {
    logger.error({ type, err: err?.code || err?.message }, 'securityEvent write failed');
  }
}

export async function countRecentEvents({ userId, types, sinceMs }) {
  try {
    return await prisma.securityEvent.count({ where: { userId, type: { in: types }, createdAt: { gt: new Date(Date.now() - sinceMs) } } });
  } catch (err) {
    logger.error({ err: err?.code || err?.message }, 'securityEvent count failed');
    return 0; // counting is advisory; the write path itself still fails closed
  }
}

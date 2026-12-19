// Scheduled job execution. One global "tick" per hour bucket (JobRun.jobKey UNIQUE => runs once even with several
// instances or duplicate SQS deliveries). Each business is processed independently; one failure never blocks the others.
import { prisma } from '../config/prisma.js';
import { logger } from '../utils/logger.js';
import { runChecksForBusiness } from './alerts.js';
import { hourBucket } from './alertRules.js';
import { getQueue } from '../integrations/registry.js';

const STALE_MS = 10 * 60_000;

export async function runTick({ scheduledFor, now = new Date(), force = false, check = runChecksForBusiness } = {}) {
  const jobKey = `tick:${hourBucket(scheduledFor || now)}`;
  try {
    await prisma.jobRun.create({ data: { jobKey, type: 'tick' } });
  } catch (e) {
    if (e?.code !== 'P2002') throw e;
    const ex = await prisma.jobRun.findUnique({ where: { jobKey } });
    const takeover = ex && (ex.status === 'FAILED' || (ex.status === 'RUNNING' && Date.now() - ex.startedAt.getTime() > STALE_MS));
    if (!takeover) return { skipped: true, jobKey, status: ex?.status };
    await prisma.jobRun.update({ where: { jobKey }, data: { status: 'RUNNING', error: null, startedAt: new Date() } });
  }
  const summary = { businesses: 0, created: 0, failed: 0 };
  try {
    let cursor;
    for (;;) {
      const batch = await prisma.business.findMany({ where: { status: 'ACTIVE' }, select: { id: true }, orderBy: { id: 'asc' }, take: 50, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}) });
      if (!batch.length) break;
      for (const b of batch) {
        summary.businesses += 1;
        try { summary.created += (await check(b.id, { now: new Date(scheduledFor || now), force })).created; }
        catch (err) { summary.failed += 1; logger.error({ businessId: b.id, err: err?.code || err?.message }, 'alert check failed for business'); }
      }
      cursor = batch[batch.length - 1].id;
    }
    await prisma.jobRun.update({ where: { jobKey }, data: { status: 'DONE', summary, finishedAt: new Date() } });
    return { skipped: false, jobKey, ...summary };
  } catch (err) {
    await prisma.jobRun.update({ where: { jobKey }, data: { status: 'FAILED', error: String(err?.message).slice(0, 300), finishedAt: new Date() } }).catch(() => {});
    throw err;
  }
}

export const handleJobMessage = async (msg) => {
  if (msg?.type !== 'tick') throw new Error(`unknown job type: ${String(msg?.type).slice(0, 40)}`);
  return runTick({ scheduledFor: msg.scheduledFor });
};

// Enqueue through the configured queue (SQS in AWS mode). The local queue is a development stand-in and is drained inline.
export async function enqueueTick(scheduledFor = new Date().toISOString()) {
  const q = getQueue();
  await q.send({ type: 'tick', scheduledFor });
  if (q.provider === 'local') await q.drain(handleJobMessage);
  return { queued: true, provider: q.provider };
}

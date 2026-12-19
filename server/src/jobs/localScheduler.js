// Development scheduler: calls runTick once per new hour bucket. In AWS mode EventBridge Scheduler -> SQS -> Lambda does this
// instead, so this is only started when LOCAL_SCHEDULER=true. Several local instances are safe (JobRun is UNIQUE per hour).
import { logger } from '../utils/logger.js';
import { hourBucket } from '../services/alertRules.js';

const defaultRun = async (args) => (await import('../services/jobs.js')).runTick(args);

export const shouldRun = (lastBucket, now) => hourBucket(now) !== lastBucket;

export function startLocalScheduler({ intervalMs = 60_000, run = defaultRun, clock = () => new Date() } = {}) {
  let last = null;
  const tick = async () => {
    const now = clock();
    if (!shouldRun(last, now)) return;
    last = hourBucket(now);
    try { logger.info(await run({ scheduledFor: now.toISOString() }), 'local scheduler tick'); } catch (err) { logger.error({ err: err?.message }, 'local scheduler tick failed'); }
  };
  const timer = setInterval(tick, intervalMs); timer.unref?.();
  tick();
  return () => clearInterval(timer);
}

// Machine-to-machine endpoint called by the AWS worker Lambda (EventBridge Scheduler -> SQS -> Lambda -> here).
// Authenticated by an HMAC over the exact body + timestamp; it performs no financial writes (notifications only).
import express, { Router } from 'express';
import { verifyJobRequest } from '../services/jobAuth.js';
import { handleJobMessage } from '../services/jobs.js';
import { recordSecurityEvent } from '../services/securityEvents.js';
import { ok } from '../utils/http.js';

const fail = (res, status, code, message) => res.status(status).json({ success: false, data: null, error: { code, message } });

const r = Router();
r.post('/jobs/run', express.raw({ type: () => true, limit: '10kb' }), async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  const v = verifyJobRequest({ secret: process.env.INTERNAL_JOB_SECRET, timestamp: req.get('x-sarathi-timestamp'), signature: req.get('x-sarathi-signature'), rawBody: raw });
  if (!v.ok) {
    await recordSecurityEvent({ type: 'JOB_AUTH_FAILED', severity: 'WARN', details: { reason: v.reason } });
    return fail(res, 401, 'JOB_AUTH_FAILED', 'Unauthorised.');
  }
  let msg; try { msg = JSON.parse(raw); } catch { return fail(res, 400, 'BAD_JSON', 'Body must be JSON.'); }
  if (msg?.type !== 'tick') return fail(res, 400, 'UNKNOWN_JOB', 'Unknown job type.');
  return ok(res, await handleJobMessage(msg));
});
export default r;

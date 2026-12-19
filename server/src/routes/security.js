import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { requireAuth, requirePermission, ctxOf } from '../middleware/auth.js';
import * as S from '../validators/schemas.js';
import { ok } from '../utils/http.js';
import { heavyLimiter } from '../middleware/rateLimiters.js';
import { securityStatus, setWritesEnabled, verifyAudit, auditCheckpoint, listSecurityEvents } from '../services/security.js';

const r = Router();
r.use(requireAuth);
r.get('/security/status', requirePermission('settings.read'), async (req, res) => ok(res, await securityStatus(req.auth.businessId)));
// Business kill switch (owner only). State-set semantics, so repeating it is naturally idempotent.
r.post('/security/kill-switch', requirePermission('killswitch.business.toggle'), validate({ body: S.security.killSwitch }), async (req, res) =>
  ok(res, await setWritesEnabled(ctxOf(req), req.valid.body.enabled)));
r.get('/security/audit-verify', requirePermission('audit.verify'), heavyLimiter, validate({ query: S.security.verify }), async (req, res) =>
  ok(res, await verifyAudit(req.auth.businessId, req.valid.query.batch)));
r.get('/security/checkpoint', requirePermission('audit.verify'), async (req, res) => ok(res, await auditCheckpoint(req.auth.businessId)));
r.get('/security/events', requirePermission('audit.read'), async (req, res) => ok(res, await listSecurityEvents(req.auth.businessId)));
export default r;

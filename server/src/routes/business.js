import { Router } from 'express';
import { prisma } from '../config/prisma.js';
import { validate } from '../middleware/validate.js';
import { requireAuth, requirePermission, requireAnyPermission, assertPermission, ctxOf } from '../middleware/auth.js';
import * as S from '../validators/schemas.js';
import { ok, idemKey } from '../utils/http.js';
import { audit } from '../services/audit.js';
import { getSettings, updateSettings, settingsSchema } from '../services/settings.js';
import { settingsPermissionFor } from '../gateway/permissions.js';
import { guardedTx } from '../gateway/core.js';
import { runIdempotent } from '../gateway/idempotency.js';
import { loadDemoData, clearDemoData } from '../services/demo.js';
import { exportAll } from '../services/exports.js';
import { requestAccountDeletion, cancelAccountDeletion } from '../services/security.js';
import { listCategories } from '../services/lists.js';
import { conflict, notFound } from '../middleware/errorHandler.js';
import { authLimiter } from '../middleware/rateLimiters.js';

const r = Router();
r.use(requireAuth);

r.get('/business', requirePermission('settings.read'), async (req, res) => ok(res, await prisma.business.findUnique({ where: { id: req.auth.businessId } })));
r.put('/business', requirePermission('business.profile.update'), validate({ body: S.business }), async (req, res) => {
  const ctx = ctxOf(req);
  const out = await guardedTx(ctx, { allowWhenDisabled: true }, async (tx) => {
    const before = await tx.business.findUnique({ where: { id: ctx.businessId } });
    const after = await tx.business.update({ where: { id: ctx.businessId }, data: req.valid.body });
    await audit(tx, ctx, { entity: 'Business', entityId: ctx.businessId, action: 'UPDATE', before, after });
    return after;
  });
  ok(res, out);
});
r.post('/business/demo-data', requirePermission('demo.load'), async (req, res) => {
  const ctx = ctxOf(req);
  const out = await runIdempotent(ctx, { scope: 'demo.load', key: idemKey(req), body: {}, status: 201 }, () => loadDemoData(ctx));
  if (out.replay) res.set('Idempotent-Replay', 'true');
  ok(res, out.data, 201);
});
r.delete('/business/demo-data', requirePermission('demo.clear'), async (req, res) => ok(res, await clearDemoData(ctxOf(req))));

r.get('/settings', requirePermission('settings.read'), async (req, res) => ok(res, await getSettings(req.auth.businessId)));
r.put('/settings', requireAnyPermission(['settings.update.general', 'settings.update.threshold']), validate({ body: settingsSchema }), async (req, res) => {
  assertPermission(req, settingsPermissionFor(req.valid.body)); // threshold-type keys need OWNER
  ok(res, await updateSettings(ctxOf(req), req.valid.body));
});

r.get('/categories', requirePermission('ledger.read'), async (req, res) => ok(res, await listCategories(req.auth.businessId)));
r.post('/categories', requirePermission('category.manage'), validate({ body: S.expense.category }), async (req, res) => {
  const ctx = ctxOf(req);
  const name = req.valid.body.name;
  const { defaults } = await listCategories(ctx.businessId);
  if (defaults.some((d) => d.toLowerCase() === name.toLowerCase())) throw conflict('Ye category pehle se hai.', 'DUPLICATE');
  const out = await runIdempotent(ctx, { scope: 'category.create', key: idemKey(req), body: { name }, status: 201 }, () => guardedTx(ctx, { allowWhenDisabled: true }, async (tx) => {
    const c = await tx.category.create({ data: { businessId: ctx.businessId, name } });
    await audit(tx, ctx, { entity: 'Category', entityId: c.id, action: 'CREATE', after: c });
    return c;
  }));
  if (out.replay) res.set('Idempotent-Replay', 'true');
  ok(res, out.data, 201);
});
r.delete('/categories/:id', requirePermission('category.manage'), async (req, res) => {
  const ctx = ctxOf(req);
  await guardedTx(ctx, { allowWhenDisabled: true }, async (tx) => {
    const c = await tx.category.findFirst({ where: { id: req.params.id, businessId: ctx.businessId } });
    if (!c) throw notFound('Category nahi mili.');
    await tx.category.delete({ where: { id: c.id } });
    await audit(tx, ctx, { entity: 'Category', entityId: c.id, action: 'DELETE', before: c });
  });
  ok(res, { deleted: true });
});

r.get('/export', requirePermission('export.backup'), async (req, res) => {
  res.setHeader('Content-Disposition', 'attachment; filename="sarathi-backup.json"');
  ok(res, await exportAll(req.auth.businessId));
});

// Account deletion is a SOFT delete: writes stop immediately, nothing is hard-deleted, the owner can cancel during the
// grace period (see docs/RECOVERY_RUNBOOK.md for the support-run purge and the legal-retention caveat).
const requestDeletion = async (req, res) => ok(res, await requestAccountDeletion(ctxOf(req), req.valid.body.password));
r.delete('/account', requirePermission('account.delete.request'), authLimiter, validate({ body: S.auth.deleteAccount }), requestDeletion); // legacy path
r.post('/account/delete-request', requirePermission('account.delete.request'), authLimiter, validate({ body: S.auth.deleteAccount }), requestDeletion);
r.post('/account/cancel-deletion', requirePermission('account.delete.request'), authLimiter, validate({ body: S.auth.cancelDeletion }), async (req, res) =>
  ok(res, await cancelAccountDeletion(ctxOf(req), req.valid.body.password)));
export default r;

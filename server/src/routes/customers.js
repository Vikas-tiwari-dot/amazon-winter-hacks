import { Router } from 'express';
import { prisma } from '../config/prisma.js';
import { validate } from '../middleware/validate.js';
import { requireAuth, requirePermission, requireAnyPermission, assertPermission, ctxOf } from '../middleware/auth.js';
import * as S from '../validators/schemas.js';
import { ok, idemKey } from '../utils/http.js';
import { createCustomer } from '../services/ops.js';
import { guardedTx } from '../gateway/core.js';
import { runIdempotent } from '../gateway/idempotency.js';
import * as C from '../services/customers.js';
import { ledgerCsv, ledgerPdf } from '../services/exports.js';

const r = Router();
r.use(requireAuth);

r.get('/', requirePermission('customer.read'), validate({ query: S.customer.list }), async (req, res) => ok(res, await C.listCustomers(req.auth.businessId, req.valid.query)));
r.post('/', requirePermission('customer.create'), validate({ body: S.customer.create }), async (req, res) => {
  const ctx = ctxOf(req);
  const out = await runIdempotent(ctx, { scope: 'customer.create', key: idemKey(req), body: req.valid.body, status: 201 }, async () => {
    const c = await guardedTx(ctx, {}, (tx) => createCustomer(tx, ctx, req.valid.body));
    return C.getCustomerDetail(ctx.businessId, c.id);
  });
  if (out.replay) res.set('Idempotent-Replay', 'true');
  ok(res, out.data, 201);
});
r.get('/:id', requirePermission('customer.read'), async (req, res) => ok(res, await C.getCustomerDetail(req.auth.businessId, req.params.id)));
r.put('/:id', requireAnyPermission(['customer.update', 'customer.creditlimit.update']), validate({ body: S.customer.update }), async (req, res) => {
  if (Object.prototype.hasOwnProperty.call(req.valid.body, 'creditLimit')) assertPermission(req, 'customer.creditlimit.update');
  if (Object.keys(req.valid.body).some((k) => k !== 'creditLimit')) assertPermission(req, 'customer.update');
  await C.updateCustomer(ctxOf(req), req.params.id, req.valid.body);
  ok(res, await C.getCustomerDetail(req.auth.businessId, req.params.id));
});
r.delete('/:id', requirePermission('customer.delete'), async (req, res) => ok(res, await C.deleteCustomer(ctxOf(req), req.params.id)));

r.get('/:id/ledger', requirePermission('ledger.read'), validate({ query: S.customer.ledger }), async (req, res) => {
  if (req.valid.query.format === 'csv') assertPermission(req, 'export.csv');
  if (req.valid.query.format === 'pdf') assertPermission(req, 'export.pdf');
  const ledger = await C.getLedger(req.auth.businessId, req.params.id);
  const { format } = req.valid.query;
  if (format === 'json') return ok(res, ledger);
  const shop = (await prisma.business.findUnique({ where: { id: req.auth.businessId } })).name;
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="khata-${ledger.customer.name.replace(/[^a-z0-9]/gi, '_')}.csv"`);
    return res.send(ledgerCsv(ledger));
  }
  if (format === 'pdf') return ledgerPdf(res, ledger, shop);
  return ok(res, { text: C.ledgerText(ledger, shop) });
});
r.get('/:id/reminder', requirePermission('customer.read'), validate({ query: S.customer.reminder }), async (req, res) =>
  ok(res, await C.buildReminder(req.auth.businessId, req.params.id, req.valid.query.lang)));
export default r;

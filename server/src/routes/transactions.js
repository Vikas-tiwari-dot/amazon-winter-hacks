import { Router } from 'express';
import { prisma } from '../config/prisma.js';
import { validate } from '../middleware/validate.js';
import { requireAuth, requirePermission, ctxOf } from '../middleware/auth.js';
import * as S from '../validators/schemas.js';
import { ok, idemKey } from '../utils/http.js';
import { createSale, addExpense, addCredit, addRepayment, undoTransaction } from '../services/ops.js';
import { executeForm } from '../services/pending.js';
import { listSales, listExpenses, listCredits } from '../services/lists.js';
import { listAudit } from '../services/audit.js';
import { getCustomerDetail } from '../services/customers.js';
import { notFound } from '../middleware/errorHandler.js';

const r = Router();
r.use(requireAuth);

// Manual forms are the FORM channel: the user composed every field and pressed Save, so no separate card is needed, but
// the write still goes through the Safe Write Gateway (permission, Idempotency-Key, large-amount re-confirm / step-up,
// business lock, kill switch, post-write verification, chained audit). Response shapes are unchanged.
async function form(req, res, { operation, params, run, toData = (x) => x, status = 201 }) {
  const { data, replay } = await executeForm(ctxOf(req), {
    operation, params, idempotencyKey: idemKey(req), run, toData,
    evidence: { confirmAmount: req.valid.body.confirmAmount, stepUpPassword: req.valid.body.stepUpPassword },
  });
  if (replay) res.set('Idempotent-Replay', 'true');
  return { data, status };
}
const strip = (body) => { const { confirmAmount, stepUpPassword, ...d } = body; return d; }; // eslint-disable-line no-unused-vars

r.get('/sales', requirePermission('ledger.read'), validate({ query: S.sale.list }), async (req, res) => ok(res, await listSales(req.auth.businessId, req.valid.query)));
r.get('/sales/:id', requirePermission('ledger.read'), async (req, res) => {
  const s = await prisma.sale.findFirst({ where: { id: req.params.id, businessId: req.auth.businessId }, include: { customer: { select: { name: true } }, product: { select: { name: true, unit: true } } } });
  if (!s) throw notFound('Sale nahi mili.');
  ok(res, s);
});
r.post('/sales', requirePermission('sale.create'), validate({ body: S.sale.create }), async (req, res) => {
  const o = await form(req, res, { operation: 'ADD_SALE', params: strip(req.valid.body), run: (tx, p, c) => createSale(tx, c, p) });
  ok(res, o.data, o.status);
});

r.get('/expenses', requirePermission('expense.read'), validate({ query: S.expense.list }), async (req, res) => ok(res, await listExpenses(req.auth.businessId, req.valid.query)));
r.post('/expenses', requirePermission('expense.create'), validate({ body: S.expense.create }), async (req, res) => {
  const o = await form(req, res, { operation: 'ADD_EXPENSE', params: strip(req.valid.body), run: (tx, p, c) => addExpense(tx, c, p) });
  ok(res, o.data, o.status);
});

r.get('/credits', requirePermission('ledger.read'), validate({ query: S.credit.list }), async (req, res) => ok(res, await listCredits(req.auth.businessId, req.valid.query)));
const creditToData = (out) => ({ ...out, outstanding: out.outstanding.toString() });
r.post('/credits', requirePermission('credit.create'), validate({ body: S.credit.create }), async (req, res) => {
  const d = strip(req.valid.body);
  const o = await form(req, res, { operation: 'ADD_CREDIT', params: d, run: (tx, p, c) => addCredit(tx, c, p), toData: creditToData });
  ok(res, { ...o.data, customer: await getCustomerDetail(req.auth.businessId, d.customerId) }, o.status); // fresh customer view, also on replay
});
r.post('/credits/repayment', requirePermission('repayment.create'), validate({ body: S.credit.create }), async (req, res) => {
  const d = strip(req.valid.body);
  const o = await form(req, res, { operation: 'RECORD_REPAYMENT', params: d, run: (tx, p, c) => addRepayment(tx, c, p), toData: creditToData });
  ok(res, { ...o.data, customer: await getCustomerDetail(req.auth.businessId, d.customerId) }, o.status);
});

// Undo creates a compensating (reversal) entry; the original stays visible in history.
r.post('/transactions/:id/undo', requirePermission('transaction.undo'), validate({ body: S.undo }), async (req, res) => {
  const { kind } = req.valid.body;
  const o = await form(req, res, { operation: 'UNDO', params: { undo: { kind, id: req.params.id } }, run: (tx, p, c) => undoTransaction(tx, c, p.undo.kind, p.undo.id), status: 200 });
  ok(res, o.data, o.status);
});
r.get('/audit', requirePermission('audit.read'), validate({ query: S.audit }), async (req, res) => ok(res, await listAudit(req.auth.businessId, req.valid.query)));
export default r;

import { Router } from 'express';
import { prisma } from '../config/prisma.js';
import { validate } from '../middleware/validate.js';
import { requireAuth, requirePermission, requireAnyPermission, assertPermission, ctxOf } from '../middleware/auth.js';
import * as S from '../validators/schemas.js';
import { ok, idemKey } from '../utils/http.js';
import { createProduct, moveStock, getProduct } from '../services/ops.js';
import * as P from '../services/products.js';
import { listMovements } from '../services/lists.js';
import { getSettings } from '../services/settings.js';
import { executeForm } from '../services/pending.js';
import { guardedTx } from '../gateway/core.js';
import { runIdempotent } from '../gateway/idempotency.js';

const r = Router();
r.use(requireAuth);

r.get('/products', requirePermission('inventory.read'), validate({ query: S.product.list }), async (req, res) => ok(res, await P.listProducts(req.auth.businessId, req.valid.query)));
r.post('/products', requirePermission('product.create'), validate({ body: S.product.create }), async (req, res) => {
  const ctx = ctxOf(req);
  const body = { ...req.valid.body };
  if (!body.lowStockThreshold) body.lowStockThreshold = (await getSettings(ctx.businessId)).lowStockDefault;
  const out = await runIdempotent(ctx, { scope: 'product.create', key: idemKey(req), body, status: 201 }, async () => P.serializeProduct(await guardedTx(ctx, {}, (tx) => createProduct(tx, ctx, body))));
  if (out.replay) res.set('Idempotent-Replay', 'true');
  ok(res, out.data, 201);
});
r.get('/products/:id', requirePermission('inventory.read'), async (req, res) => ok(res, P.serializeProduct(await getProduct(prisma, req.auth.businessId, req.params.id, { allowArchived: true }))));
r.put('/products/:id', requirePermission('product.update'), validate({ body: S.product.update }), async (req, res) =>
  ok(res, P.serializeProduct(await P.updateProduct(ctxOf(req), req.params.id, req.valid.body))));
r.delete('/products/:id', requirePermission('product.delete'), async (req, res) => ok(res, await P.deleteProduct(ctxOf(req), req.params.id)));
r.get('/products/:id/movements', requirePermission('inventory.read'), validate({ query: S.paging }), async (req, res) => {
  await getProduct(prisma, req.auth.businessId, req.params.id, { allowArchived: true });
  ok(res, await listMovements(req.auth.businessId, req.params.id, req.valid.query));
});
const MOVEMENT = { IN: ['ADD_STOCK', 'stock.in'], OUT: ['REMOVE_STOCK', 'stock.out'], ADJUST: ['UPDATE_STOCK', 'stock.adjust'] };
r.post('/inventory/movement', requireAnyPermission(['stock.in', 'stock.out', 'stock.adjust']), validate({ body: S.product.movement }), async (req, res) => {
  const [operation, permission] = MOVEMENT[req.valid.body.type];
  assertPermission(req, permission);
  const { data, replay } = await executeForm(ctxOf(req), {
    operation, params: req.valid.body, idempotencyKey: idemKey(req), run: (tx, p, c) => moveStock(tx, c, p),
    toData: (out) => ({ movement: out.movement, product: P.serializeProduct(out.product) }),
  });
  if (replay) res.set('Idempotent-Replay', 'true');
  ok(res, data, 201);
});
r.get('/inventory/low-stock', requirePermission('inventory.read'), async (req, res) => ok(res, await P.lowStock(req.auth.businessId)));
export default r;

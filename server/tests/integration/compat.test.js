// Old-client / new-server compatibility: a client built BEFORE SARATHI 2.0 (no Idempotency-Key, no payloadHash,
// confirm by id only, no asrConfidence) must keep working while the rollout modes are 'log'. Response shapes are unchanged.
import { describe, it, expect, beforeEach } from 'vitest';
import { prisma, resetDb, signup, mkCustomer, mkProduct, say, outstanding } from '../helpers.js';

beforeEach(resetDb);

describe('API compatibility with the previous client', () => {
  it('manual forms: no key, same response shapes, same status codes', async () => {
    const a = await signup('compat');
    const c = await mkCustomer(a.api, 'Ramesh');
    const p = await mkProduct(a.api, { name: 'Cheeni', unit: 'kg', quantity: 10 });
    const sale = await a.api.post('/api/sales', { amount: 100, paymentMode: 'CASH' });
    expect(sale.status).toBe(201);
    expect(Object.keys(sale.body.data).sort()).toEqual(['sale', 'warnings']);
    const exp = await a.api.post('/api/expenses', { amount: 40, category: 'Rent' });
    expect(exp.status).toBe(201); expect(exp.body.data.expense).toBeDefined();
    const cr = await a.api.post('/api/credits', { customerId: c.id, amount: 300 });
    expect(cr.status).toBe(201);
    expect(cr.body.data).toMatchObject({ outstanding: '300' });
    expect(cr.body.data.credit).toBeDefined(); expect(cr.body.data.customer.id).toBe(c.id);
    expect((await a.api.post('/api/credits/repayment', { customerId: c.id, amount: 100 })).status).toBe(201);
    const mv = await a.api.post('/api/inventory/movement', { productId: p.id, type: 'IN', quantity: 5 });
    expect(mv.status).toBe(201);
    expect(Object.keys(mv.body.data).sort()).toEqual(['movement', 'product']);
    expect((await a.api.post(`/api/transactions/${sale.body.data.sale.id}/undo`, { kind: 'sale', confirm: true })).status).toBe(200);
    expect(await outstanding(a.api, c.id)).toBe(200);
  });
  it('voice: understand -> confirm by id only (no hash, no confidence) still works', async () => {
    const a = await signup('compat2');
    const c = await mkCustomer(a.api, 'Ramesh');
    const u = await say(a.api, 'Ramesh ko 500 rupaye udhaar diya', 's-compat-01');
    expect(u.body.data.state).toBe('awaiting_confirmation');
    const done = await a.api.post('/api/voice/confirm', { pendingActionId: u.body.data.pending.id });
    expect(done.status).toBe(200);
    expect(Object.keys(done.body.data)).toEqual(expect.arrayContaining(['pending', 'result', 'message']));
    expect(await outstanding(a.api, c.id)).toBe(500);
  });
  it('existing users (owners created before the upgrade) work through the membership fallback and backfill', async () => {
    const a = await signup('compat3');
    await prisma.businessMembership.deleteMany({ where: { userId: a.userId } }); // simulate a pre-migration user without a membership row
    const { env } = await import('../../src/config/env.js');
    env.RBAC_MODE = 'log';
    try {
      expect((await a.api.post('/api/sales', { amount: 10 })).status).toBe(201); // treated as OWNER during rollout, with a warning
    } finally { env.RBAC_MODE = 'enforce'; }
    expect((await a.api.post('/api/sales', { amount: 10 })).status).toBe(403); // enforce mode: no membership, no access (fail closed)
  });
  it('manual-form and voice flows share one idempotency store: a form retried by an old client with no key is simply a new write (documented)', async () => {
    const a = await signup('compat4');
    await a.api.post('/api/sales', { amount: 10 });
    await a.api.post('/api/sales', { amount: 10 });
    expect(await prisma.sale.count({ where: { businessId: a.businessId } })).toBe(2);
  });
});

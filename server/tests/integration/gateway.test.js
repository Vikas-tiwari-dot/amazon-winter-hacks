// SARATHI 2.0 Safe Write Gateway: kill switches, concurrency, idempotency, audit chain, failure and recovery.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { prisma, resetDb, signup, addMember, mkCustomer, mkProduct, credit, outstanding, idem } from '../helpers.js';
import { env } from '../../src/config/env.js';
import { verifyChain } from '../../src/services/auditChain.js';
import { ensureSystemFlags } from '../../src/config/bootstrap.js';

beforeEach(resetDb);
afterEach(() => { env.IDEMPOTENCY_MODE = 'log'; env.AUDIT_CHAIN_MODE = 'enforce'; });
const sales = (businessId) => prisma.sale.count({ where: { businessId } });

describe('K. kill switches', () => {
  it('K1 business switch: writes 503 (incl. undo), reads and the owner switch keep working, other tenants unaffected', async () => {
    const a = await signup('k1'); const b = await signup('k1b');
    const s = await a.api.post('/api/sales', { amount: 100 });
    expect((await a.api.post('/api/security/kill-switch', { enabled: false })).body.data.writesEnabled).toBe(false);
    const blocked = await a.api.post('/api/sales', { amount: 100 });
    expect(blocked.status).toBe(503);
    expect(blocked.body.error.code).toBe('WRITES_DISABLED');
    expect((await a.api.post(`/api/transactions/${s.body.data.sale.id}/undo`, { kind: 'sale', confirm: true })).status).toBe(503);
    expect((await a.api.get('/api/dashboard/summary')).status).toBe(200);
    expect((await b.api.post('/api/sales', { amount: 100 })).status).toBe(201);
    expect(await sales(a.businessId)).toBe(1);
    await a.api.post('/api/security/kill-switch', { enabled: true });
    expect((await a.api.post('/api/sales', { amount: 100 })).status).toBe(201);
  });
  it('K2 system switch blocks every tenant; K3 a missing flag row fails closed', async () => {
    const a = await signup('k2'); const b = await signup('k2b');
    await prisma.systemFlag.update({ where: { key: 'global_writes_enabled' }, data: { value: false } });
    expect((await a.api.post('/api/sales', { amount: 1 })).status).toBe(503);
    expect((await b.api.post('/api/sales', { amount: 1 })).status).toBe(503);
    await prisma.systemFlag.delete({ where: { key: 'global_writes_enabled' } });
    expect((await a.api.post('/api/sales', { amount: 1 })).body.error.code).toBe('WRITES_DISABLED');
    await ensureSystemFlags();
    expect((await a.api.post('/api/sales', { amount: 1 })).status).toBe(201);
  });
  it('C3 writes racing the switch either commit before it or are rejected; none commit after', async () => {
    const a = await signup('c3');
    const writes = Array.from({ length: 6 }, () => a.api.post('/api/sales', { amount: 10 }));
    const toggle = a.api.post('/api/security/kill-switch', { enabled: false });
    const results = await Promise.all([...writes, toggle]);
    const tog = await prisma.auditLog.findFirst({ where: { businessId: a.businessId, action: 'KILL_SWITCH' } });
    const committed = await prisma.auditLog.findMany({ where: { businessId: a.businessId, entity: 'Sale', action: 'CREATE' } });
    expect(committed.every((r) => r.seq < tog.seq)).toBe(true);
    results.slice(0, 6).forEach((r) => expect([201, 503, 429]).toContain(r.status));
    expect((await prisma.sale.count({ where: { businessId: a.businessId } }))).toBe(committed.length);
  });
  it('a pending-deletion business is write-blocked, cannot be re-enabled until deletion is cancelled; nothing is hard-deleted', async () => {
    const a = await signup('del');
    await mkCustomer(a.api, 'Ramesh');
    const del = await a.api.post('/api/account/delete-request', { password: 'Password@123', confirmText: 'DELETE' });
    expect(del.body.data.pendingDeletion).toBe(true);
    expect((await a.api.post('/api/sales', { amount: 1 })).status).toBe(503);
    expect((await a.api.post('/api/security/kill-switch', { enabled: true })).body.error.code).toBe('PENDING_DELETION');
    expect((await a.api.post('/api/account/cancel-deletion', { password: 'Password@123' })).body.data.status).toBe('ACTIVE');
    expect((await a.api.post('/api/security/kill-switch', { enabled: true })).status).toBe(200);
    expect((await a.api.post('/api/sales', { amount: 1 })).status).toBe(201);
    expect(await prisma.customer.count({ where: { businessId: a.businessId } })).toBe(1);
  });
});

describe('I. idempotency of manual writes', () => {
  it('I1 same key + same body written once; replay returns the identical response with the replay header', async () => {
    const a = await signup('i1'); const h = idem();
    const post = () => a.api.post('/api/sales', { amount: 250 }).set(h);
    const rs = await Promise.all(Array.from({ length: 5 }, post));
    expect(rs.every((r) => [201, 429].includes(r.status))).toBe(true);
    expect(await sales(a.businessId)).toBe(1);
    const again = await post();
    expect(again.status).toBe(201);
    expect(again.headers['idempotent-replay']).toBe('true');
    expect(again.body.data.sale.id).toBe(rs.find((r) => r.status === 201).body.data.sale.id);
  });
  it('I2 same key + different body is 422; I3 keys are scoped per user; I4 missing key is 400 only in enforce mode', async () => {
    const a = await signup('i2'); const m = await addMember(a, 'MANAGER'); const h = idem();
    expect((await a.api.post('/api/sales', { amount: 100 }).set(h)).status).toBe(201);
    const reuse = await a.api.post('/api/sales', { amount: 101 }).set(h);
    expect(reuse.status).toBe(422);
    expect(reuse.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await m.api.post('/api/sales', { amount: 100 }).set(h)).status).toBe(201); // other user, same key string: independent
    expect(await sales(a.businessId)).toBe(2);
    expect((await a.api.post('/api/sales', { amount: 5 })).status).toBe(201); // old client: no key, log mode
    env.IDEMPOTENCY_MODE = 'enforce';
    const missing = await a.api.post('/api/sales', { amount: 5 });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });
  it('I5 master-data creates are idempotent too (customers, products, members)', async () => {
    const a = await signup('i5'); const h1 = idem(); const h2 = idem(); const h3 = idem();
    for (const [url, body, h] of [['/api/customers', { name: 'Ramesh' }, h1], ['/api/products', { name: 'Atta', unit: 'kg' }, h2],
      ['/api/members', { email: 'x1@t.example', name: 'X', role: 'STAFF', password: 'Password@123' }, h3]]) {
      const r1 = await a.api.post(url, body).set(h); const r2 = await a.api.post(url, body).set(h);
      expect(r1.status).toBe(201); expect(r2.status).toBe(201); expect(r2.headers['idempotent-replay']).toBe('true');
    }
    expect(await prisma.customer.count({ where: { businessId: a.businessId } })).toBe(1);
    expect(await prisma.product.count({ where: { businessId: a.businessId } })).toBe(1);
    expect(await prisma.user.count({ where: { email: 'x1@t.example' } })).toBe(1);
  });
  it('large manual amounts need the typed amount (FORM channel); step-up needs the password', async () => {
    const a = await signup('i6');
    expect((await a.api.post('/api/sales', { amount: 15000 })).body.error.code).toBe('EXTRA_CONFIRM_REQUIRED');
    expect((await a.api.post('/api/sales', { amount: 15000, confirmAmount: '15000' })).status).toBe(201);
    expect((await a.api.post('/api/sales', { amount: 150000, confirmAmount: '150000' })).body.error.code).toBe('STEP_UP_REQUIRED');
    expect((await a.api.post('/api/sales', { amount: 150000, confirmAmount: '150000', stepUpPassword: 'Password@123' })).status).toBe(201);
  });
});

describe('C. concurrency', () => {
  it('C1 two concurrent repayments exceeding the balance: exactly one succeeds, balance never negative', async () => {
    for (let run = 0; run < 5; run += 1) {
      const a = await signup(`c1${run}`);
      const c = await mkCustomer(a.api, 'Ramesh');
      await credit(a.api, c.id, 500);
      const rs = await Promise.all([a.api.post('/api/credits/repayment', { customerId: c.id, amount: 400 }), a.api.post('/api/credits/repayment', { customerId: c.id, amount: 400 })]);
      expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await outstanding(a.api, c.id)).toBe(100);
    }
  }, 60_000);
  it('C2 many concurrent writes across businesses leave every audit chain valid and gap-free', async () => {
    const shops = await Promise.all([signup('c2a'), signup('c2b'), signup('c2c')]);
    await Promise.all(shops.flatMap((s) => Array.from({ length: 8 }, (_, i) => s.api.post('/api/sales', { amount: 10 + i }).set(idem()))));
    for (const s of shops) {
      const v = await verifyChain(prisma, s.businessId);
      expect(v, JSON.stringify(v)).toMatchObject({ ok: true });
      const seqs = (await prisma.auditLog.findMany({ where: { businessId: s.businessId, seq: { not: null } }, orderBy: { seq: 'asc' }, select: { seq: true } })).map((r) => Number(r.seq));
      expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    }
  }, 60_000);
  it('C4 undo twice concurrently creates exactly one reversal', async () => {
    const a = await signup('c4');
    const s = (await a.api.post('/api/sales', { amount: 100 })).body.data.sale;
    const rs = await Promise.all([1, 2].map(() => a.api.post(`/api/transactions/${s.id}/undo`, { kind: 'sale', confirm: true })));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await prisma.sale.count({ where: { businessId: a.businessId, reversalOfId: s.id } })).toBe(1);
  });
  it('H1 one business flooding writes cannot starve another business', async () => {
    const a = await signup('h1a'); const b = await signup('h1b');
    const flood = Array.from({ length: 40 }, () => a.api.post('/api/sales', { amount: 1 }));
    const other = await b.api.post('/api/sales', { amount: 1 });
    expect(other.status).toBe(201);
    const rs = await Promise.all(flood);
    expect(rs.every((r) => [201, 429, 503].includes(r.status))).toBe(true);
    expect(rs.some((r) => r.status === 429)).toBe(true);
  }, 60_000);
  it('C5 concurrent stock decrements never drive stock below zero', async () => {
    const a = await signup('c5');
    const p = await mkProduct(a.api, { name: 'Cheeni', unit: 'kg', quantity: 5 });
    await Promise.all(Array.from({ length: 6 }, () => a.api.post('/api/inventory/movement', { productId: p.id, type: 'OUT', quantity: 1 })));
    expect(Number((await prisma.product.findUnique({ where: { id: p.id } })).quantity)).toBeGreaterThanOrEqual(0);
  });
});

describe('F. failure and recovery: a failed write is never reported as success', () => {
  it('F1 a DB fault inside the write rolls everything back and the user is told', async () => {
    const a = await signup('f1');
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION t_boom() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'boom'; END; $$ LANGUAGE plpgsql`);
    await prisma.$executeRawUnsafe('CREATE TRIGGER t_boom BEFORE INSERT ON "Sale" FOR EACH ROW EXECUTE FUNCTION t_boom()');
    try {
      const r = await a.api.post('/api/sales', { amount: 100 });
      expect(r.status).toBeGreaterThanOrEqual(500);
      expect(r.body.success).toBe(false);
      expect(await sales(a.businessId)).toBe(0);
      expect(await prisma.auditLog.count({ where: { businessId: a.businessId, entity: 'Sale' } })).toBe(0);
      expect(await prisma.pendingAction.count({ where: { businessId: a.businessId, status: 'EXECUTED' } })).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS t_boom ON "Sale"');
      await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS t_boom()');
    }
    expect((await a.api.post('/api/sales', { amount: 100 })).status).toBe(201); // recovers once the fault is gone
  });
  it('AUDIT_CHAIN_MODE=enforce fails closed when the chain is missing (writes rejected, nothing saved)', async () => {
    const a = await signup('f2');
    await prisma.auditLog.deleteMany({ where: { businessId: a.businessId } });
    await prisma.auditChainHead.delete({ where: { businessId: a.businessId } });
    const r = await a.api.post('/api/sales', { amount: 100 });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('AUDIT_NOT_INITIALIZED');
    expect(await sales(a.businessId)).toBe(0);
  });
});

describe('D. audit chain: tamper evidence', () => {
  async function shop() {
    const a = await signup('d');
    for (let i = 0; i < 4; i += 1) await a.api.post('/api/sales', { amount: 10 + i });
    return a;
  }
  it('D0 a fresh chain verifies, also through the API', async () => {
    const a = await shop();
    expect((await verifyChain(prisma, a.businessId)).ok).toBe(true);
    expect((await a.api.get('/api/security/audit-verify')).body.data.ok).toBe(true);
    expect((await a.api.get('/api/security/checkpoint')).body.data.seq).toBeDefined();
  });
  it('D1 editing a chained row is detected at that sequence number', async () => {
    const a = await shop();
    const row = await prisma.auditLog.findFirst({ where: { businessId: a.businessId, seq: 3n } });
    await prisma.$executeRawUnsafe(`UPDATE "AuditLog" SET "canonical" = replace("canonical", '"action":"CREATE"', '"action":"DELETE"') WHERE id = '${row.id}'`);
    const v = await verifyChain(prisma, a.businessId);
    expect(v.ok).toBe(false); expect(v.firstBadSeq).toBe('3'); expect(['HASH_MISMATCH', 'FIELD_MISMATCH']).toContain(v.reason);
  });
  it('D2 deleting a middle row (gap) or the tail (head mismatch) is detected', async () => {
    const a = await shop();
    await prisma.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE "businessId" = '${a.businessId}' AND seq = 3`);
    expect((await verifyChain(prisma, a.businessId)).reason).toBe('GAP');
    const b = await shop();
    await prisma.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE "businessId" = '${b.businessId}' AND seq = (SELECT max(seq) FROM "AuditLog" WHERE "businessId" = '${b.businessId}')`);
    expect((await verifyChain(prisma, b.businessId)).reason).toBe('HEAD_MISMATCH');
  });
  it('D4 legacy (pre-chain) rows are committed to by the genesis digest; editing one later is detected', async () => {
    const a = await signup('d4');
    await prisma.auditLog.create({ data: { businessId: a.businessId, entity: 'Sale', entityId: 'legacy1', action: 'CREATE' } });
    await prisma.auditLog.deleteMany({ where: { businessId: a.businessId, entity: 'AuditChain' } });
    await prisma.auditChainHead.delete({ where: { businessId: a.businessId } });
    const { initChain } = await import('../../src/services/auditChain.js');
    expect((await initChain(prisma, a.businessId)).legacyRows).toBe(1);
    expect((await verifyChain(prisma, a.businessId)).ok).toBe(true);
    await prisma.$executeRawUnsafe(`UPDATE "AuditLog" SET action = 'DELETE' WHERE "businessId" = '${a.businessId}' AND "entityId" = 'legacy1'`);
    expect((await verifyChain(prisma, a.businessId)).reason).toBe('LEGACY_DIGEST_MISMATCH');
  });
  it('D5 every executed write has a chained audit row carrying the actor role', async () => {
    const a = await signup('d5'); const m = await addMember(a, 'MANAGER');
    await m.api.post('/api/sales', { amount: 10 });
    const r = await prisma.auditLog.findFirst({ where: { businessId: a.businessId, entity: 'Sale' } });
    expect(r).toMatchObject({ actorRole: 'MANAGER', chainVersion: 1 });
    expect(r.hash).toHaveLength(64);
  });
  it('settings and threshold changes are audited', async () => {
    const a = await signup('d6');
    await a.api.put('/api/settings', { confirmThreshold: 20000 });
    expect(await prisma.auditLog.count({ where: { businessId: a.businessId, entity: 'Settings', action: 'UPDATE' } })).toBe(1);
  });
});

describe('credit limit mode', () => {
  it('WARN (default) allows and warns; BLOCK refuses and writes nothing', async () => {
    const a = await signup('cl');
    const c = await mkCustomer(a.api, 'Ramesh', { creditLimit: 1000 });
    const warn = await a.api.post('/api/credits', { customerId: c.id, amount: 1500 });
    expect(warn.status).toBe(201);
    expect((await a.api.put('/api/settings', { creditLimitMode: 'BLOCK' })).status).toBe(200);
    const blocked = await a.api.post('/api/credits', { customerId: c.id, amount: 1 });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('CREDIT_LIMIT_EXCEEDED');
    expect(await outstanding(a.api, c.id)).toBe(1500);
  });
});

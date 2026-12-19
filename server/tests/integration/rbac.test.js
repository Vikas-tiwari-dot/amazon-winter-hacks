// SARATHI 2.0 RBAC: every role against representative routes, field-level filtering, membership invariants, tenant isolation.
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app, prisma, resetDb, signup, addMember, mkCustomer, mkProduct, say, idem } from '../helpers.js';

beforeEach(resetDb);
const ROLES = ['OWNER', 'MANAGER', 'ACCOUNTANT', 'STAFF', 'VIEWER'];
async function team() {
  const owner = await signup('rbac');
  const by = { OWNER: owner };
  for (const r of ROLES.slice(1)) by[r] = await addMember(owner, r);
  const c = await mkCustomer(owner.api, 'Ramesh');
  const p = await mkProduct(owner.api, { name: 'Cheeni', unit: 'kg', quantity: 50 });
  return { owner, by, c, p };
}
// [label, call, roles that must NOT be forbidden]
const CASES = (c, p) => [
  ['POST /sales', (a) => a.post('/api/sales', { amount: 100 }), ['OWNER', 'MANAGER', 'STAFF']],
  ['POST /expenses', (a) => a.post('/api/expenses', { amount: 100, category: 'Rent' }), ['OWNER', 'MANAGER', 'ACCOUNTANT']],
  ['POST /credits', (a) => a.post('/api/credits', { customerId: c.id, amount: 100 }), ['OWNER', 'MANAGER', 'STAFF']],
  ['POST /credits/repayment', (a) => a.post('/api/credits/repayment', { customerId: c.id, amount: 1 }), ['OWNER', 'MANAGER', 'ACCOUNTANT', 'STAFF']],
  ['POST /inventory/movement IN', (a) => a.post('/api/inventory/movement', { productId: p.id, type: 'IN', quantity: 1 }), ['OWNER', 'MANAGER', 'STAFF']],
  ['POST /inventory/movement OUT', (a) => a.post('/api/inventory/movement', { productId: p.id, type: 'OUT', quantity: 1 }), ['OWNER', 'MANAGER']],
  ['POST /products', (a) => a.post('/api/products', { name: `P${Math.random()}` }), ['OWNER', 'MANAGER']],
  ['POST /customers', (a) => a.post('/api/customers', { name: `C${Math.random().toString(36).slice(2, 7)}` }), ['OWNER', 'MANAGER', 'STAFF']],
  ['PUT /customers/:id creditLimit', (a) => a.put(`/api/customers/${c.id}`, { creditLimit: 5000 }), ['OWNER', 'MANAGER']],
  ['GET /expenses', (a) => a.get('/api/expenses'), ['OWNER', 'MANAGER', 'ACCOUNTANT']],
  ['GET /sales', (a) => a.get('/api/sales'), ROLES],
  ['GET /reports/daily', (a) => a.get('/api/reports/daily'), ['OWNER', 'MANAGER', 'ACCOUNTANT']],
  ['GET /reports/export csv', (a) => a.get('/api/reports/export?format=csv'), ['OWNER', 'MANAGER', 'ACCOUNTANT']],
  ['GET /export (backup)', (a) => a.get('/api/export'), ['OWNER']],
  ['GET /audit', (a) => a.get('/api/audit'), ['OWNER', 'MANAGER', 'ACCOUNTANT']],
  ['GET /security/audit-verify', (a) => a.get('/api/security/audit-verify'), ['OWNER']],
  ['POST /security/kill-switch', (a) => a.post('/api/security/kill-switch', { enabled: true }), ['OWNER']],
  ['PUT /settings threshold', (a) => a.put('/api/settings', { confirmThreshold: 20000 }), ['OWNER']],
  ['PUT /settings general', (a) => a.put('/api/settings', { language: 'en' }), ['OWNER', 'MANAGER']],
  ['PUT /business', (a) => a.put('/api/business', { name: 'Renamed' }), ['OWNER', 'MANAGER']],
  ['POST /business/demo-data', (a) => a.post('/api/business/demo-data'), ['OWNER']],
  ['GET /members', (a) => a.get('/api/members'), ['OWNER', 'MANAGER']],
  ['POST /members', (a) => a.post('/api/members', { email: `m${Math.random().toString(36).slice(2, 8)}@t.example`, name: 'M', role: 'STAFF', password: 'Password@123' }), ['OWNER']],
  ['POST /voice/understand', (a) => say(a, 'madad', `s-${Math.random().toString(36).slice(2, 10)}`), ['OWNER', 'MANAGER', 'ACCOUNTANT', 'STAFF']],
];

describe('R1 role x route matrix', () => {
  it('every role gets exactly the access in the approved matrix (403 FORBIDDEN_ROLE vs allowed)', async () => {
    const { by, c, p } = await team();
    for (const [label, call, allowed] of CASES(c, p)) {
      for (const role of ROLES) {
        const r = await call(by[role].api);
        const forbidden = r.status === 403 && r.body?.error?.code === 'FORBIDDEN_ROLE';
        expect(forbidden, `${role} ${label} -> ${r.status} ${r.body?.error?.code}`).toBe(!allowed.includes(role));
      }
    }
  }, 120_000);
  it('unauthenticated requests are 401 on every private area', async () => {
    for (const path of ['/api/sales', '/api/members', '/api/security/status', '/api/dashboard/summary', '/api/customers']) {
      expect((await request(app).get(path)).status).toBe(401);
    }
  });
});

describe('R2 router coverage', () => {
  it('every private route declares a permission (deny by default)', async () => {
    const mods = await Promise.all(['business', 'transactions', 'inventory', 'reports', 'members', 'security', 'customers', 'voice'].map((n) => import(`../../src/routes/${n}.js`)));
    const missing = [];
    for (const { default: router } of mods) {
      for (const layer of router.stack) {
        if (!layer.route) continue;
        const tagged = layer.route.stack.some((l) => l.handle?.permission);
        if (!tagged) missing.push(`${Object.keys(layer.route.methods)} ${layer.route.path}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('R3-R4 membership', () => {
  it('R3 suspending a member takes effect immediately even though their token is still valid', async () => {
    const { owner, by } = await team();
    expect((await by.STAFF.api.get('/api/sales')).status).toBe(200);
    expect((await owner.api.patch(`/api/members/${by.STAFF.membershipId}`, { status: 'SUSPENDED' })).status).toBe(200);
    const r = await by.STAFF.api.get('/api/sales');
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('MEMBERSHIP_INACTIVE');
    expect((await request(app).post('/api/auth/login').send({ email: by.STAFF.email, password: 'Password@123' })).status).toBe(403);
  });
  it('R4 last-owner invariant, no self-change, concurrent demotions never leave zero owners', async () => {
    const { owner } = await team();
    const me = (await owner.api.get('/api/members')).body.data.find((m) => m.userId === owner.userId);
    expect((await owner.api.patch(`/api/members/${me.id}`, { role: 'MANAGER' })).body.error.code).toBe('SELF_CHANGE');
    const second = await addMember(owner, 'OWNER');
    const results = await Promise.all([
      owner.api.patch(`/api/members/${second.membershipId}`, { role: 'MANAGER' }),
      second.api.patch(`/api/members/${me.id}`, { role: 'MANAGER' }),
    ]);
    const owners = await prisma.businessMembership.count({ where: { businessId: owner.businessId, role: 'OWNER', status: 'ACTIVE' } });
    expect(owners).toBeGreaterThanOrEqual(1);
    expect(results.some((r) => r.status === 200)).toBe(true);
  });
  it('a removed member loses their sessions (refresh tokens revoked)', async () => {
    const { owner, by } = await team();
    const login = await request(app).post('/api/auth/login').send({ email: by.STAFF.email, password: 'Password@123' });
    await owner.api.patch(`/api/members/${by.STAFF.membershipId}`, { status: 'REMOVED' });
    expect((await request(app).post('/api/auth/refresh').send({ refreshToken: login.body.data.refreshToken })).status).toBe(401);
  });
  it('new members must change their temporary password', async () => {
    const { by } = await team();
    const me = (await by.STAFF.api.get('/api/auth/me')).body.data;
    expect(me.user.mustChangePassword).toBe(true);
    expect(me.user.role).toBe('STAFF');
  });
});

describe('R5-R6 staff ceiling and field filtering', () => {
  it('R5 STAFF cannot post above the configured ceiling; owner can raise it; managers are unaffected', async () => {
    const { by, owner } = await team();
    const over = await by.STAFF.api.post('/api/sales', { amount: 6000 });
    expect(over.status).toBe(403);
    expect(over.body.error.code).toBe('ELEVATED_APPROVAL_REQUIRED');
    expect((await by.STAFF.api.post('/api/sales', { amount: 5000 })).status).toBe(201);
    expect((await by.MANAGER.api.post('/api/sales', { amount: 6000 })).status).toBe(201);
    expect((await owner.api.put('/api/settings', { staffTxnLimit: 0 })).status).toBe(200);
    expect((await by.STAFF.api.post('/api/sales', { amount: 6000 })).status).toBe(201);
  });
  it('R6 STAFF/VIEWER never receive profit or expense figures (dashboard, voice answers)', async () => {
    const { owner, by } = await team();
    await owner.api.post('/api/expenses', { amount: 300, category: 'Rent' });
    await owner.api.post('/api/sales', { amount: 1000 });
    const full = (await owner.api.get('/api/dashboard/summary')).body.data;
    expect(full.today.estimatedProfit).toBeDefined();
    for (const role of ['STAFF', 'VIEWER']) {
      const d = (await by[role].api.get('/api/dashboard/summary')).body.data;
      expect(d.today.estimatedProfit).toBeUndefined();
      expect(d.today.expenses).toBeUndefined();
      expect(JSON.stringify(d)).not.toMatch(/"expenses"|estimatedProfit|"type":"expense"/);
    }
    const profit = await say(by.STAFF.api, 'is mahine ka profit kitna hua', 's-rbac-profit');
    expect(profit.body.data.state).toBe('error');
  });
  it('voice proposals are refused at PROPOSE time when the role may not perform them', async () => {
    const { by } = await team();
    const r = await say(by.ACCOUNTANT.api, '500 ki sale hui', 's-rbac-acct');
    expect(r.status).toBe(403);
    expect(await prisma.pendingAction.count({ where: { userId: by.ACCOUNTANT.userId } })).toBe(0);
  });
});

describe('X. tenant isolation of the new surfaces', () => {
  it('another business cannot read or change members, security, pending actions or audit', async () => {
    const a = await team();
    const b = await signup('other');
    expect((await b.api.get('/api/members')).body.data).toHaveLength(1);
    expect((await b.api.patch(`/api/members/${a.by.STAFF.membershipId}`, { status: 'SUSPENDED' })).status).toBe(404);
    const st = (await b.api.get('/api/security/status')).body.data;
    expect(st.writesEnabled).toBe(true);
    expect((await b.api.post('/api/security/kill-switch', { enabled: false })).status).toBe(200);
    expect((await a.owner.api.post('/api/sales', { amount: 10 })).status).toBe(201); // A unaffected by B's kill switch
    expect((await b.api.get('/api/audit')).body.data.total).toBeLessThanOrEqual(1);
  });
});

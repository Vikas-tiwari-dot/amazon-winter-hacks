import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app, prisma, resetDb, signup, mkCustomer, mkProduct, credit, outstanding, client } from '../helpers.js';

beforeEach(resetDb);

describe('1. registration and login', () => {
  it('registers, logs in, returns /me, and rejects bad credentials', async () => {
    const u = await signup('reg');
    const me = await u.api.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe(u.email);
    expect(me.body.data.business.name).toBe('Shop reg');

    const login = await request(app).post('/api/auth/login').send({ email: u.email, password: 'Password@123' });
    expect(login.status).toBe(200);
    expect(login.body.data.accessToken).toBeTruthy();

    const bad = await request(app).post('/api/auth/login').send({ email: u.email, password: 'wrong-password' });
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('BAD_CREDENTIALS');

    const dup = await request(app).post('/api/auth/register').send({ email: u.email, password: 'Password@123', name: 'x', shopName: 'y' });
    expect(dup.status).toBe(409);
  });

  it('locks the account after repeated failures', async () => {
    const u = await signup('lock');
    for (let i = 0; i < 5; i++) await request(app).post('/api/auth/login').send({ email: u.email, password: 'bad-bad-bad' });
    const res = await request(app).post('/api/auth/login').send({ email: u.email, password: 'Password@123' });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('rotates refresh tokens and detects reuse', async () => {
    const u = await signup('rot');
    const r1 = await request(app).post('/api/auth/refresh').send({ refreshToken: u.refreshToken });
    expect(r1.status).toBe(200);
    const reuse = await request(app).post('/api/auth/refresh').send({ refreshToken: u.refreshToken });
    expect(reuse.status).toBe(401);
    const afterTheft = await request(app).post('/api/auth/refresh').send({ refreshToken: r1.body.data.refreshToken });
    expect(afterTheft.status).toBe(401); // whole token family revoked
  });

  it('password reset flow (dev stub returns the token)', async () => {
    const u = await signup('pw');
    const f = await request(app).post('/api/auth/forgot-password').send({ email: u.email });
    expect(f.body.data.devToken).toBeTruthy();
    const r = await request(app).post('/api/auth/reset-password').send({ token: f.body.data.devToken, password: 'NewPassword@1' });
    expect(r.status).toBe(200);
    const login = await request(app).post('/api/auth/login').send({ email: u.email, password: 'NewPassword@1' });
    expect(login.status).toBe(200);
  });
});

describe('2/3. sales and expenses', () => {
  it('adds a sale (2)', async () => {
    const { api } = await signup();
    const res = await api.post('/api/sales', { amount: 2000, paymentMode: 'CASH', note: 'test' });
    expect(res.status).toBe(201);
    expect(Number(res.body.data.sale.amount)).toBe(2000);
    const list = await api.get('/api/sales');
    expect(list.body.data.total).toBe(1);
    expect(Number(list.body.data.totalAmount)).toBe(2000);
  });
  it('adds an expense (3)', async () => {
    const { api } = await signup();
    const res = await api.post('/api/expenses', { amount: 300, category: 'Electricity' });
    expect(res.status).toBe(201);
    expect(res.body.data.expense.category).toBe('Electricity');
  });
  it('rejects zero / negative amounts', async () => {
    const { api } = await signup();
    expect((await api.post('/api/sales', { amount: 0 })).status).toBe(400);
    expect((await api.post('/api/expenses', { amount: -5 })).status).toBe(400);
  });
  it('credit-mode sale creates a customer credit entry', async () => {
    const { api } = await signup();
    const c = await mkCustomer(api, 'Meena');
    const res = await api.post('/api/sales', { amount: 140, paymentMode: 'UDHAAR', customerId: c.id });
    expect(res.status).toBe(201);
    expect(await outstanding(api, c.id)).toBe(140);
  });
});

describe('4/5. udhaar and repayment', () => {
  it('adds 500 credit for Ramesh (4), then 200 repayment -> outstanding 300 (5)', async () => {
    const { api } = await signup();
    const ramesh = await mkCustomer(api, 'Ramesh');
    const c = await credit(api, ramesh.id, 500);
    expect(c.status).toBe(201);
    expect(await outstanding(api, ramesh.id)).toBe(500);
    const r = await api.post('/api/credits/repayment', { customerId: ramesh.id, amount: 200 });
    expect(r.status).toBe(201);
    expect(Number(r.body.data.outstanding)).toBe(300);
    const ledger = (await api.get(`/api/customers/${ramesh.id}/ledger`)).body.data;
    expect(Number(ledger.summary.totalCredit)).toBe(500);
    expect(Number(ledger.summary.totalRepayment)).toBe(200);
    expect(Number(ledger.summary.outstanding)).toBe(300);
    expect(ledger.rows.map((x) => Number(x.balance))).toEqual([500, 300]);
  });
  it('rejects a repayment larger than the outstanding amount', async () => {
    const { api } = await signup();
    const c = await mkCustomer(api, 'Suresh');
    await credit(api, c.id, 100);
    const r = await api.post('/api/credits/repayment', { customerId: c.id, amount: 500 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('REPAYMENT_EXCEEDS_OUTSTANDING');
    expect(await outstanding(api, c.id)).toBe(100);
  });
  it('credit limit gives a warning, not a block', async () => {
    const { api } = await signup();
    const c = await mkCustomer(api, 'Imran', { creditLimit: 1000 });
    const r = await credit(api, c.id, 1500);
    expect(r.status).toBe(201);
    expect(r.body.data.warnings.length).toBe(1);
  });
  it('customer with history cannot be deleted (archive instead); empty customer can', async () => {
    const { api } = await signup();
    const a = await mkCustomer(api, 'Has History');
    await credit(api, a.id, 10);
    const del = await api.del(`/api/customers/${a.id}`);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('HAS_HISTORY');
    expect((await api.put(`/api/customers/${a.id}`, { archived: true })).body.data.archived).toBe(true);
    const b = await mkCustomer(api, 'Empty');
    expect((await api.del(`/api/customers/${b.id}`)).status).toBe(200);
  });
  it('duplicate customer names are rejected', async () => {
    const { api } = await signup();
    await mkCustomer(api, 'Ramesh');
    expect((await api.post('/api/customers', { name: 'ramesh ji' })).status).toBe(409);
  });
  it('validates Indian phone numbers', async () => {
    const { api } = await signup();
    expect((await api.post('/api/customers', { name: 'Bad Phone', phone: '12345' })).status).toBe(400);
    const ok = await api.post('/api/customers', { name: 'Good Phone', phone: '98765 43210' });
    expect(ok.body.data.phone).toBe('+919876543210');
  });
});

describe('6/7/8. inventory', () => {
  it('adds stock (6), removes stock (7) and blocks negative stock', async () => {
    const { api } = await signup();
    const p = await mkProduct(api, { name: 'Cheeni', unit: 'kg', quantity: 8, lowStockThreshold: 10, aliases: ['sugar'] });
    const inn = await api.post('/api/inventory/movement', { productId: p.id, type: 'IN', quantity: 20 });
    expect(inn.status).toBe(201);
    expect(Number(inn.body.data.product.quantity)).toBe(28);
    const out = await api.post('/api/inventory/movement', { productId: p.id, type: 'OUT', quantity: 5, reason: 'damage' });
    expect(Number(out.body.data.product.quantity)).toBe(23);
    const neg = await api.post('/api/inventory/movement', { productId: p.id, type: 'OUT', quantity: 500 });
    expect(neg.status).toBe(409);
    expect(neg.body.error.code).toBe('INSUFFICIENT_STOCK');
    const hist = await api.get(`/api/products/${p.id}/movements`);
    expect(hist.body.data.total).toBe(3); // opening + in + out (failed out rolled back)
  });
  it('low-stock alert (8): Sugar 8 kg with threshold 10', async () => {
    const { api } = await signup();
    await mkProduct(api, { name: 'Cheeni', unit: 'kg', quantity: 8, lowStockThreshold: 10 });
    await mkProduct(api, { name: 'Atta', unit: 'kg', quantity: 50, lowStockThreshold: 10 });
    const low = await api.get('/api/inventory/low-stock');
    expect(low.body.data.map((p) => p.name)).toEqual(['Cheeni']);
    expect(low.body.data[0].low).toBe(true);
  });
  it('a sale with product + quantity reduces stock; undo restores it (17)', async () => {
    const { api } = await signup();
    const p = await mkProduct(api, { name: 'Chawal', unit: 'kg', quantity: 23, sellingPrice: 60 });
    const sale = await api.post('/api/sales', { amount: 180, productId: p.id, quantity: 3 });
    expect(Number((await api.get(`/api/products/${p.id}`)).body.data.quantity)).toBe(20);
    const undo = await api.post(`/api/transactions/${sale.body.data.sale.id}/undo`, { kind: 'sale', confirm: true });
    expect(undo.status).toBe(200);
    expect(Number((await api.get(`/api/products/${p.id}`)).body.data.quantity)).toBe(23);
    const sales = (await api.get('/api/sales')).body.data;
    expect(sales.items.length).toBe(2); // original + reversal, nothing deleted
    expect(Number(sales.totalAmount)).toBe(0);
    expect((await api.post(`/api/transactions/${sale.body.data.sale.id}/undo`, { kind: 'sale', confirm: true })).status).toBe(409);
  });
  it('products with history cannot be deleted', async () => {
    const { api } = await signup();
    const p = await mkProduct(api, { name: 'Tel', unit: 'litre', quantity: 5 });
    expect((await api.del(`/api/products/${p.id}`)).body.error.code).toBe('HAS_HISTORY');
  });
});

describe('17. undo creates a reversal and restores balance', () => {
  it('credit undo', async () => {
    const { api, businessId } = await signup();
    const c = await mkCustomer(api, 'Ramesh');
    const cr = await credit(api, c.id, 500);
    expect((await api.post(`/api/transactions/${cr.body.data.credit.id}/undo`, { kind: 'credit' })).status).toBe(400); // needs confirm:true
    const undo = await api.post(`/api/transactions/${cr.body.data.credit.id}/undo`, { kind: 'credit', confirm: true });
    expect(undo.status).toBe(200);
    expect(await outstanding(api, c.id)).toBe(0);
    const rows = await prisma.creditTransaction.findMany({ where: { businessId }, orderBy: { createdAt: 'asc' } });
    expect(rows.map((r) => r.kind)).toEqual(['CREDIT', 'REVERSAL']);
    expect(rows[0].reversedAt).not.toBeNull();
    expect(Number(rows[1].delta)).toBe(-500);
    const audit = await prisma.auditLog.findMany({ where: { businessId, action: 'UNDO' } });
    expect(audit.length).toBe(1);
  });
  it('expense undo nets to zero', async () => {
    const { api } = await signup();
    const e = await api.post('/api/expenses', { amount: 300 });
    await api.post(`/api/transactions/${e.body.data.expense.id}/undo`, { kind: 'expense', confirm: true });
    expect(Number((await api.get('/api/expenses')).body.data.totalAmount)).toBe(0);
  });
});

describe('manual extra confirmation above the threshold (16)', () => {
  it('needs the amount typed again', async () => {
    const { api } = await signup();
    const res = await api.post('/api/sales', { amount: 15000 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EXTRA_CONFIRM_REQUIRED');
    expect((await api.post('/api/sales', { amount: 15000, confirmAmount: '14000' })).status).toBe(409);
    expect((await api.post('/api/sales', { amount: 15000, confirmAmount: '15000' })).status).toBe(201);
    // configurable threshold
    await api.put('/api/settings', { confirmThreshold: 500 });
    expect((await api.post('/api/expenses', { amount: 800 })).status).toBe(409);
  });
});

describe('14. business A cannot read or modify business B', () => {
  it('isolates every resource', async () => {
    const A = await signup('A');
    const B = await signup('B');
    const c = await mkCustomer(A.api, 'Ramesh');
    const cr = await credit(A.api, c.id, 500);
    const p = await mkProduct(A.api, { name: 'Cheeni', unit: 'kg', quantity: 5 });
    const sale = await A.api.post('/api/sales', { amount: 100 });

    expect((await B.api.get(`/api/customers/${c.id}`)).status).toBe(404);
    expect((await B.api.get(`/api/customers/${c.id}/ledger`)).status).toBe(404);
    expect((await B.api.put(`/api/customers/${c.id}`, { name: 'Hacked' })).status).toBe(404);
    expect((await B.api.del(`/api/customers/${c.id}`)).status).toBe(404);
    expect((await B.api.get(`/api/customers/${c.id}/reminder`)).status).toBe(404);
    expect((await credit(B.api, c.id, 10)).status).toBe(404);
    expect((await B.api.post('/api/credits/repayment', { customerId: c.id, amount: 10 })).status).toBe(404);
    expect((await B.api.get(`/api/products/${p.id}`)).status).toBe(404);
    expect((await B.api.post('/api/inventory/movement', { productId: p.id, type: 'IN', quantity: 5 })).status).toBe(404);
    expect((await B.api.post('/api/sales', { amount: 50, productId: p.id, quantity: 1 })).status).toBe(404);
    expect((await B.api.get(`/api/sales/${sale.body.data.sale.id}`)).status).toBe(404);
    expect((await B.api.post(`/api/transactions/${cr.body.data.credit.id}/undo`, { kind: 'credit', confirm: true })).status).toBe(404);
    expect((await B.api.post(`/api/transactions/${sale.body.data.sale.id}/undo`, { kind: 'sale', confirm: true })).status).toBe(404);

    expect((await B.api.get('/api/customers')).body.data.total).toBe(0);
    expect((await B.api.get('/api/sales')).body.data.total).toBe(0);
    expect((await B.api.get('/api/audit')).body.data.total).toBe(0);
    expect(Number((await B.api.get('/api/dashboard/summary')).body.data.today.outstanding)).toBe(0);
    // A is untouched
    expect(await outstanding(A.api, c.id)).toBe(500);
    expect((await A.api.get(`/api/customers/${c.id}`)).body.data.name).toBe('Ramesh');
  });
});

describe('reports, dashboard, exports, settings, account', () => {
  it('daily report and dashboard reconcile with entries; profit is labelled estimated', async () => {
    const { api } = await signup();
    await api.post('/api/sales', { amount: 5200 });
    await api.post('/api/expenses', { amount: 1200, category: 'Rent' });
    const c = await mkCustomer(api, 'Ramesh');
    await credit(api, c.id, 500);
    const d = (await api.get('/api/dashboard/summary')).body.data;
    expect(Number(d.today.sales)).toBe(5200);
    expect(Number(d.today.expenses)).toBe(1200);
    expect(Number(d.today.estimatedProfit)).toBe(4000);
    expect(Number(d.today.outstanding)).toBe(500);
    expect(d.profitNote).toMatch(/not exact accounting profit/i);
    expect(d.speech).toMatch(/estimated profit ₹4,000/);
    expect(d.series).toHaveLength(7);
    expect(d.topCustomers[0].name).toBe('Ramesh');
    const rep = (await api.get('/api/reports/daily')).body.data;
    expect(rep.expenseByCategory[0]).toMatchObject({ category: 'Rent', amount: 1200 });
    const csv = await api.get('/api/reports/export?format=csv');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('estimated_profit');
    const pdf = await api.get('/api/reports/export?format=pdf').buffer(true).parse((res, cb) => { const ch = []; res.on('data', (x) => ch.push(x)); res.on('end', () => cb(null, Buffer.concat(ch))); });
    expect(pdf.headers['content-type']).toMatch(/pdf/);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
  });
  it('WhatsApp reminder is generated, never sent', async () => {
    const { api } = await signup();
    const c = await mkCustomer(api, 'Ramesh', { phone: '9876543210' });
    expect((await api.get(`/api/customers/${c.id}/reminder`)).status).toBe(409); // no dues
    await credit(api, c.id, 500);
    const r = (await api.get(`/api/customers/${c.id}/reminder?lang=en`)).body.data;
    expect(r.text).toContain('₹500');
    expect(r.whatsappLink).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
  });
  it('customer ledger exports as CSV and text', async () => {
    const { api } = await signup();
    const c = await mkCustomer(api, 'Ramesh');
    await credit(api, c.id, 500);
    const csv = await api.get(`/api/customers/${c.id}/ledger?format=csv`);
    expect(csv.text.split('\n')[0]).toBe('date,type,amount,running_balance,note,source,status');
    expect((await api.get(`/api/customers/${c.id}/ledger?format=text`)).body.data.text).toContain('Ramesh');
  });
  it('settings, full export and account deletion', async () => {
    const u = await signup('del');
    expect((await u.api.put('/api/settings', { speechRate: 0.8, language: 'en' })).body.data.speechRate).toBe(0.8);
    expect((await u.api.put('/api/settings', { speechRate: 9 })).status).toBe(400);
    await mkCustomer(u.api, 'Ramesh');
    const exp = (await u.api.get('/api/export')).body.data;
    expect(exp.customers).toHaveLength(1);
    expect(JSON.stringify(exp)).not.toMatch(/passwordHash/);
    expect((await u.api.del('/api/account', { password: 'Password@123', confirmText: 'nope' })).status).toBe(400);
    expect((await u.api.del('/api/account', { password: 'wrong', confirmText: 'DELETE' })).status).toBe(401);
    // SARATHI 2.0: account deletion is a SOFT delete (grace period); nothing is hard-deleted and writes stop at once
    const del = await u.api.del('/api/account', { password: 'Password@123', confirmText: 'DELETE' });
    expect(del.status).toBe(200);
    expect(del.body.data).toMatchObject({ deleted: false, pendingDeletion: true });
    expect(await prisma.business.count()).toBe(1);
    expect(await prisma.customer.count()).toBe(1);
    expect((await u.api.post('/api/sales', { amount: 10 })).status).toBe(503);
  });
  it('demo data reconciles and clears with one call', async () => {
    const { api } = await signup('demo');
    expect((await api.post('/api/business/demo-data')).status).toBe(201);
    expect((await api.post('/api/business/demo-data')).status).toBe(409);
    const custs = (await api.get('/api/customers?pageSize=50')).body.data.items;
    expect(custs).toHaveLength(8);
    const by = Object.fromEntries(custs.map((c) => [c.name, c]));
    expect(Number(by.Ramesh.outstanding)).toBe(1500); // 2000 credit - 500 repayment
    expect(Number(by.Ramesh.totalCredit)).toBe(2000);
    expect(Number(by.Suresh.outstanding)).toBe(0);
    expect(Number(by.Meena.outstanding)).toBe(490); // 350 credit + 140 credit sale
    expect(by.Rakesh.overdue).toBe(true);
    const low = (await api.get('/api/inventory/low-stock')).body.data.map((p) => p.name).sort();
    expect(low).toEqual(['Cheeni', 'Tel']);
    const prods = (await api.get('/api/products')).body.data;
    expect(prods).toHaveLength(12);
    expect(Number(prods.find((p) => p.name === 'Cheeni').quantity)).toBe(8);
    expect(prods.every((p) => p.isDemo)).toBe(true);
    const dash = (await api.get('/api/dashboard/summary')).body.data;
    expect(dash.hasDemoData).toBe(true);
    expect((await api.del('/api/business/demo-data')).status).toBe(200);
    expect((await api.get('/api/customers')).body.data.total).toBe(0);
    expect((await api.get('/api/products')).body.data).toHaveLength(0);
    expect((await api.get('/api/sales')).body.data.total).toBe(0);
  });
});

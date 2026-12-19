// Demo data. Everything is flagged isDemo so it can be cleared with one tap. Created only through the
// same operations real data uses, so balances and stock reconcile exactly.
import { prisma } from '../config/prisma.js';
import { guardedTx } from '../gateway/core.js';
import { audit } from './audit.js';
import { conflict } from '../middleware/errorHandler.js';
import { istAt, addDays, istStartOfDay } from '../utils/time.js';
import { D } from '../utils/money.js';
import {
  createCustomer, createProduct, createSale, addExpense, addCredit, addRepayment, applyStock,
} from './ops.js';

const CUSTOMERS = [
  ['Ramesh', '99999 00001'], ['Rakesh', '99999 00002'], ['Sunita', '99999 00003'], ['Suresh', '99999 00004'],
  ['Meena', '99999 00005'], ['Imran', '99999 00006'], ['Gurpreet', '99999 00007'], ['Lakshmi', '99999 00008'],
];

// name, unit, buy, sell, final qty, low threshold, aliases
const PRODUCTS = [
  ['Atta', 'kg', 42, 48, 35, 15, ['flour', 'aata', 'आटा']],
  ['Chawal', 'kg', 52, 60, 40, 15, ['rice', 'चावल']],
  ['Cheeni', 'kg', 41, 46, 8, 10, ['sugar', 'चीनी']], // LOW
  ['Tel', 'litre', 135, 150, 4, 5, ['oil', 'तेल']], // LOW
  ['Dal', 'kg', 105, 120, 22, 8, ['daal', 'दाल']],
  ['Chai Patti', 'packet', 95, 110, 18, 6, ['tea', 'chai', 'चाय पत्ती']],
  ['Doodh', 'packet', 27, 30, 25, 10, ['milk', 'दूध']],
  ['Maggi', 'packet', 12, 14, 60, 20, ['noodles']],
  ['Namak', 'packet', 18, 22, 30, 10, ['salt', 'नमक']],
  ['Sabun', 'piece', 32, 38, 28, 10, ['soap', 'साबुन']],
  ['Biscuit', 'packet', 8, 10, 50, 15, ['biscuits']],
  ['Haldi', 'packet', 33, 40, 15, 5, ['turmeric', 'हल्दी']],
];

// [daysAgo, hour, product|null, qty, amount, mode, customer?]
const SALES = [
  [6, 10, 'Atta', 5, 240, 'CASH'], [6, 12, 'Cheeni', 4, 184, 'UPI'], [6, 15, 'Maggi', 12, 168, 'CASH'], [6, 17, 'Doodh', 8, 240, 'CASH'], [6, 19, null, 0, 450, 'CASH'],
  [5, 10, 'Chawal', 6, 360, 'CASH'], [5, 12, 'Tel', 2, 300, 'UPI'], [5, 14, 'Dal', 3, 360, 'CASH'], [5, 16, 'Biscuit', 10, 100, 'CASH'], [5, 18, 'Sabun', 4, 152, 'CASH'],
  [4, 10, 'Cheeni', 6, 276, 'CASH'], [4, 12, 'Atta', 8, 384, 'UPI'], [4, 15, 'Chai Patti', 3, 330, 'CASH'], [4, 17, 'Namak', 5, 110, 'CASH'], [4, 19, 'Doodh', 10, 300, 'CASH'],
  [3, 10, 'Tel', 3, 450, 'CASH'], [3, 12, 'Chawal', 5, 300, 'CASH'], [3, 14, 'Maggi', 20, 280, 'UPI'], [3, 16, 'Haldi', 3, 120, 'CASH'], [3, 18, 'Dal', 4, 480, 'CASH'],
  [2, 10, 'Cheeni', 5, 230, 'CASH'], [2, 12, 'Atta', 6, 288, 'CASH'], [2, 14, 'Sabun', 6, 228, 'UPI'], [2, 16, 'Biscuit', 12, 120, 'CASH'], [2, 18, null, 0, 800, 'CASH'],
  [1, 10, 'Doodh', 12, 360, 'CASH'], [1, 12, 'Chai Patti', 4, 440, 'UPI'], [1, 14, 'Tel', 2, 300, 'CASH'], [1, 16, 'Chawal', 7, 420, 'CASH'], [1, 18, 'Maggi', 15, 210, 'CASH'],
  [0, 9, 'Atta', 5, 240, 'CASH'], [0, 9, 'Cheeni', 3, 138, 'CASH'], [0, 10, 'Dal', 2, 240, 'UPI'], [0, 10, 'Doodh', 6, 180, 'CASH'], [0, 11, 'Namak', 3, 66, 'CASH'],
  [0, 11, 'Maggi', 10, 140, 'UDHAAR', 'Meena'],
];

// [daysAgo, hour, customer, kind, amount]
const CREDITS = [
  [6, 11, 'Ramesh', 'CREDIT', 2000], [3, 13, 'Ramesh', 'REPAY', 500],
  [5, 11, 'Rakesh', 'CREDIT', 800],
  [4, 11, 'Sunita', 'CREDIT', 1200], [1, 13, 'Sunita', 'REPAY', 300],
  [3, 11, 'Suresh', 'CREDIT', 600], [1, 11, 'Suresh', 'REPAY', 600],
  [2, 11, 'Meena', 'CREDIT', 350],
  [6, 12, 'Imran', 'CREDIT', 2500], [2, 13, 'Imran', 'REPAY', 1000],
  [1, 12, 'Gurpreet', 'CREDIT', 450],
  [5, 13, 'Lakshmi', 'CREDIT', 900], [0, 10, 'Lakshmi', 'REPAY', 400],
];

const EXPENSES = [
  [6, 9, 3500, 'Rent', 'Dukaan ka kiraya'], [5, 9, 300, 'Transport', 'Maal ka bhada'], [4, 9, 2200, 'Purchase of goods', 'Wholesale se maal'],
  [3, 9, 1500, 'Salary', 'Helper ki tankhwah'], [2, 9, 1450, 'Electricity', 'Bijli ka bill'], [1, 9, 250, 'Transport', 'Petrol'], [0, 9, 400, 'Maintenance', 'Shutter repair'],
];

// [daysAgo, hour, product, qty]
const RESTOCK = [[4, 8, 'Cheeni', 10], [2, 8, 'Doodh', 10]];

export async function loadDemoData(ctxBase) {
  const existing = await prisma.customer.count({ where: { businessId: ctxBase.businessId, isDemo: true } });
  if (existing) throw conflict('Demo data pehle se load hai. Pehle clear karein.', 'DEMO_EXISTS');
  const ctx = { ...ctxBase, source: 'SYSTEM', isDemo: true };
  const now = new Date();

  await guardedTx(ctx, { timeout: 120_000 }, async (tx) => {
    const cust = {};
    for (const [name, phone] of CUSTOMERS) {
      const promisedDate = name === 'Rakesh' ? addDays(istStartOfDay(now), -3) : name === 'Imran' ? addDays(istStartOfDay(now), 2) : undefined;
      cust[name] = await createCustomer(tx, ctx, { name, phone: `+91 ${phone}`, promisedDate, notes: 'Demo customer' });
    }

    // opening stock = final quantity + everything sold - everything restocked, so the week reconciles exactly
    const sold = {};
    for (const [, , p, q] of SALES) if (p) sold[p] = (sold[p] || 0) + q;
    const restocked = {};
    for (const [, , p, q] of RESTOCK) restocked[p] = (restocked[p] || 0) + q;
    const prod = {};
    for (const [name, unit, buy, sell, final, thr, aliases] of PRODUCTS) {
      const opening = final + (sold[name] || 0) - (restocked[name] || 0);
      prod[name] = await createProduct(tx, ctx, {
        name, unit, purchasePrice: buy, sellingPrice: sell, lowStockThreshold: thr, aliases, quantity: opening, date: istAt(7, 9, 0, now),
      });
    }

    const events = [];
    for (const s of SALES) events.push({ at: istAt(s[0], s[1], 0, now), run: () => createSale(tx, ctx, { amount: s[4], productId: s[2] ? prod[s[2]].id : undefined, quantity: s[3] || undefined, unit: s[2] ? prod[s[2]].unit : undefined, paymentMode: s[5], customerId: s[6] ? cust[s[6]].id : undefined, date: istAt(s[0], s[1], 0, now) }) });
    for (const c of CREDITS) events.push({ at: istAt(c[0], c[1], 30, now), run: () => (c[3] === 'CREDIT' ? addCredit : addRepayment)(tx, ctx, { customerId: cust[c[2]].id, amount: c[4], date: istAt(c[0], c[1], 30, now), note: 'Demo' }) });
    for (const e of EXPENSES) events.push({ at: istAt(e[0], e[1], 15, now), run: () => addExpense(tx, ctx, { amount: e[2], category: e[3], description: e[4], date: istAt(e[0], e[1], 15, now) }) });
    for (const r of RESTOCK) events.push({ at: istAt(r[0], r[1], 0, now), run: () => applyStock(tx, ctx, prod[r[2]].id, { type: 'IN', delta: D(r[3]), reason: 'purchase', date: istAt(r[0], r[1], 0, now) }) });
    events.sort((a, b) => a.at - b.at); // chronological so repayments never exceed balance and stock never dips below zero
    for (const ev of events) await ev.run();
  });
  return { loaded: true };
}

export async function clearDemoData(ctx) {
  const b = ctx.businessId;
  await guardedTx(ctx, { timeout: 60_000 }, async (tx) => {
    await tx.stockMovement.deleteMany({ where: { businessId: b, isDemo: true } });
    await tx.creditTransaction.deleteMany({ where: { businessId: b, isDemo: true } });
    await tx.sale.deleteMany({ where: { businessId: b, isDemo: true } });
    await tx.expense.deleteMany({ where: { businessId: b, isDemo: true } });
    // Demo customers / products that the user has since used for real data are kept (and un-flagged).
    for (const c of await tx.customer.findMany({ where: { businessId: b, isDemo: true }, select: { id: true } })) {
      const used = (await tx.creditTransaction.count({ where: { businessId: b, customerId: c.id } })) + (await tx.sale.count({ where: { businessId: b, customerId: c.id } }));
      if (used) await tx.customer.update({ where: { id: c.id }, data: { isDemo: false } });
      else await tx.customer.delete({ where: { id: c.id } });
    }
    for (const p of await tx.product.findMany({ where: { businessId: b, isDemo: true }, select: { id: true } })) {
      const used = (await tx.stockMovement.count({ where: { businessId: b, productId: p.id } })) + (await tx.sale.count({ where: { businessId: b, productId: p.id } }));
      if (used) await tx.product.update({ where: { id: p.id }, data: { isDemo: false } });
      else await tx.product.delete({ where: { id: p.id } });
    }
    await audit(tx, ctx, { entity: 'Business', entityId: b, action: 'CLEAR_DEMO' });
  });
  return { cleared: true };
}

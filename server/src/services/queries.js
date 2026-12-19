// Read-side queries shared by dashboard, reports and voice questions.
import { prisma } from '../config/prisma.js';
import { D, inr, toNum } from '../utils/money.js';
import {
  istDayRange, istStartOfDay, istStartOfWeek, istStartOfMonth, istStartOfNextMonth, istStartOfPrevMonth, addDays, istYmd, parseIstYmd,
} from '../utils/time.js';
import { customerTotals, serializeCustomer } from './customers.js';
import { listProducts } from './products.js';
import { msg, periodLabel } from './messages.js';

export const PROFIT_NOTE =
  'Estimated profit = recorded sales minus recorded expenses. Cost of goods is not tracked, so this is not exact accounting profit.';

export function resolveRange({ date, date_range } = {}, now = new Date()) {
  const today = istStartOfDay(now);
  switch (date_range) {
    case 'yesterday': return { key: 'yesterday', from: addDays(today, -1), to: today };
    case 'this_week': return { key: 'this_week', from: istStartOfWeek(now), to: addDays(today, 1) };
    case 'last_week': { const w = istStartOfWeek(now); return { key: 'last_week', from: addDays(w, -7), to: w }; }
    case 'this_month': return { key: 'this_month', from: istStartOfMonth(now), to: istStartOfNextMonth(now) };
    case 'last_month': return { key: 'last_month', from: istStartOfPrevMonth(now), to: istStartOfMonth(now) };
    case 'today': break;
    default:
  }
  if (date) {
    const from = parseIstYmd(date);
    const key = date === istYmd(now) ? 'today' : date === istYmd(addDays(today, -1)) ? 'yesterday' : 'day';
    return { key, from, to: addDays(from, 1) };
  }
  const r = istDayRange(now);
  return { key: 'today', ...r };
}

export async function periodTotals(businessId, from, to) {
  const dateWhere = { gte: from, lt: to };
  const [s, e, rep, cred, nSales, nExp, nCred] = await Promise.all([
    prisma.sale.aggregate({ where: { businessId, date: dateWhere }, _sum: { amount: true } }),
    prisma.expense.aggregate({ where: { businessId, date: dateWhere }, _sum: { amount: true } }),
    prisma.creditTransaction.aggregate({ where: { businessId, date: dateWhere, kind: 'REPAYMENT', reversedAt: null }, _sum: { amount: true } }),
    prisma.creditTransaction.aggregate({ where: { businessId, date: dateWhere, kind: 'CREDIT', reversedAt: null }, _sum: { amount: true } }),
    prisma.sale.count({ where: { businessId, date: dateWhere, amount: { gt: 0 }, reversedAt: null } }),
    prisma.expense.count({ where: { businessId, date: dateWhere, amount: { gt: 0 }, reversedAt: null } }),
    prisma.creditTransaction.count({ where: { businessId, date: dateWhere, kind: { not: 'REVERSAL' }, reversedAt: null, saleId: null } }),
  ]);
  const sales = D(s._sum.amount);
  const expenses = D(e._sum.amount);
  return {
    sales: sales.toString(), expenses: expenses.toString(), estimatedProfit: sales.minus(expenses).toString(),
    repayments: D(rep._sum.amount).toString(), creditGiven: D(cred._sum.amount).toString(),
    salesCount: nSales, expenseCount: nExp, transactionCount: nSales + nExp + nCred,
  };
}

export async function totalOutstanding(businessId) {
  const r = await prisma.creditTransaction.aggregate({ where: { businessId }, _sum: { delta: true } });
  return D(r._sum.delta);
}

export async function dailySeries(businessId, from, to) {
  const [sales, exps] = await Promise.all([
    prisma.sale.findMany({ where: { businessId, date: { gte: from, lt: to } }, select: { amount: true, date: true } }),
    prisma.expense.findMany({ where: { businessId, date: { gte: from, lt: to } }, select: { amount: true, date: true } }),
  ]);
  const map = new Map();
  for (let d = from; d < to; d = addDays(d, 1)) map.set(istYmd(d), { date: istYmd(d), sales: D(0), expenses: D(0) });
  for (const s of sales) { const m = map.get(istYmd(s.date)); if (m) m.sales = m.sales.plus(D(s.amount)); }
  for (const x of exps) { const m = map.get(istYmd(x.date)); if (m) m.expenses = m.expenses.plus(D(x.amount)); }
  return [...map.values()].map((m) => ({ date: m.date, sales: m.sales.toNumber(), expenses: m.expenses.toNumber() }));
}

export async function recentTransactions(businessId, limit = 10) {
  const [sales, exps, credits] = await Promise.all([
    prisma.sale.findMany({ where: { businessId }, orderBy: { date: 'desc' }, take: limit }),
    prisma.expense.findMany({ where: { businessId }, orderBy: { date: 'desc' }, take: limit }),
    prisma.creditTransaction.findMany({ where: { businessId }, orderBy: { date: 'desc' }, take: limit, include: { customer: { select: { name: true } } } }),
  ]);
  const status = (r, isRev) => (r.reversedAt ? 'REVERSED' : isRev ? 'REVERSAL' : 'EXECUTED');
  const items = [
    ...sales.map((s) => ({ id: s.id, type: 'sale', label: s.productName ? `Sale: ${s.productName}` : 'Sale', amount: s.amount, date: s.date, source: s.source, status: status(s, !!s.reversalOfId), isDemo: s.isDemo })),
    ...exps.map((e) => ({ id: e.id, type: 'expense', label: `Kharcha: ${e.category}`, amount: e.amount, date: e.date, source: e.source, status: status(e, !!e.reversalOfId), isDemo: e.isDemo })),
    ...credits.map((c) => ({ id: c.id, type: c.kind === 'REPAYMENT' ? 'repayment' : c.kind === 'REVERSAL' ? 'reversal' : 'credit', label: `${c.kind === 'REPAYMENT' ? 'Wapas' : 'Udhaar'}: ${c.customer.name}`, amount: c.delta, date: c.date, source: c.source, status: status(c, c.kind === 'REVERSAL'), isDemo: c.isDemo })),
  ];
  return items.sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, limit);
}

async function dueCustomers(businessId) {
  const [customers, totals] = await Promise.all([
    prisma.customer.findMany({ where: { businessId, archived: false } }),
    customerTotals(businessId),
  ]);
  return customers.map((c) => serializeCustomer(c, totals.get(c.id))).filter((c) => D(c.outstanding).gt(0)).sort((a, b) => D(b.outstanding).cmp(D(a.outstanding)));
}
export { dueCustomers };

export async function summarySpeech(businessId, lang, rangeInput) {
  const range = resolveRange(rangeInput);
  const [t, dues, low] = await Promise.all([periodTotals(businessId, range.from, range.to), dueCustomers(businessId), listProducts(businessId, { filter: 'low' })]);
  return msg(lang, 'summary', {
    period: periodLabel(lang, range.key), sales: inr(t.sales), exp: inr(t.expenses), profit: inr(t.estimatedProfit),
    dues: dues[0] ? msg(lang, 'dues_part', { name: dues[0].name, amt: inr(dues[0].outstanding) }) : '',
    low: low[0] ? msg(lang, 'low_part', { name: low[0].name }) : '',
  });
}

export async function dashboardSummary(businessId, { days = 7, lang = 'hinglish' } = {}) {
  const now = new Date();
  const today = istDayRange(now);
  const from = addDays(today.from, -(days - 1));
  const [t, outstanding, products, series, recent, dues, demoCount] = await Promise.all([
    periodTotals(businessId, today.from, today.to),
    totalOutstanding(businessId),
    listProducts(businessId, {}),
    dailySeries(businessId, from, today.to),
    recentTransactions(businessId, 8),
    dueCustomers(businessId),
    prisma.customer.count({ where: { businessId, isDemo: true } }),
  ]);
  const low = products.filter((p) => p.low);
  return {
    today: { ...t, outstanding: outstanding.toString(), inventoryItems: products.length, lowStockCount: low.length },
    series, recent,
    topCustomers: dues.slice(0, 5),
    overdue: dues.filter((c) => c.overdue),
    lowStock: low.slice(0, 6),
    hasDemoData: demoCount > 0,
    profitNote: PROFIT_NOTE,
    speech: await summarySpeech(businessId, lang, { date_range: 'today' }),
  };
}

export async function buildReport(businessId, from, to) {
  const [totals, series, split, byCat, topRaw, products, outstanding, marginSales] = await Promise.all([
    periodTotals(businessId, from, to),
    dailySeries(businessId, from, to),
    prisma.sale.groupBy({ by: ['paymentMode'], where: { businessId, date: { gte: from, lt: to } }, _sum: { amount: true } }),
    prisma.expense.groupBy({ by: ['category'], where: { businessId, date: { gte: from, lt: to } }, _sum: { amount: true } }),
    prisma.sale.groupBy({ by: ['productId'], where: { businessId, date: { gte: from, lt: to }, productId: { not: null } }, _sum: { amount: true, quantity: true } }),
    listProducts(businessId, {}),
    totalOutstanding(businessId),
    prisma.sale.findMany({ where: { businessId, date: { gte: from, lt: to }, productId: { not: null }, quantity: { not: null } }, select: { amount: true, quantity: true, product: { select: { purchasePrice: true } } }, take: 5000 }),
  ]);
  const nameOf = new Map(products.map((p) => [p.id, p]));
  const topProducts = topRaw
    .map((r) => ({ productId: r.productId, name: nameOf.get(r.productId)?.name ?? 'Unknown', amount: toNum(r._sum.amount), quantity: toNum(r._sum.quantity), unit: nameOf.get(r.productId)?.unit }))
    .filter((r) => r.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 10);
  let margin = D(0);
  let marginBase = 0;
  for (const s of marginSales) {
    if (s.product?.purchasePrice && D(s.amount).gt(0)) { margin = margin.plus(D(s.amount).minus(D(s.quantity).times(D(s.product.purchasePrice)))); marginBase++; }
  }
  const stockValue = products.reduce((a, p) => (p.purchasePrice ? a.plus(D(p.quantity).times(D(p.purchasePrice))) : a), D(0));
  return {
    range: { from, to }, totals, series,
    paymentSplit: split.map((s) => ({ mode: s.paymentMode, amount: toNum(s._sum.amount) })),
    expenseByCategory: byCat.map((c) => ({ category: c.category, amount: toNum(c._sum.amount) })).sort((a, b) => b.amount - a.amount),
    topProducts,
    outstandingNow: outstanding.toString(),
    inventory: { items: products.length, lowStock: products.filter((p) => p.low).length, stockValueAtCost: stockValue.toString() },
    marginEstimate: marginBase ? { amount: margin.toString(), basedOnSales: marginBase, note: 'Optional margin estimate using product purchase prices; only for sales that have a product, quantity and purchase price.' } : null,
    profitNote: PROFIT_NOTE,
  };
}

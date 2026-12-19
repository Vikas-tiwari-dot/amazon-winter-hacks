// Verified, READ-ONLY, tenant-scoped data tools for the advisor. Only prisma READ methods are used here (enforced by
// tests/unit/architecture.node-test.js). Financial numbers come from the same queries the dashboard/reports already use.
import { prisma } from '../../config/prisma.js';
import { periodTotals, totalOutstanding, resolveRange } from '../queries.js';
import { listCustomers } from '../customers.js';
import { lowStock } from '../products.js';
import { getSettings } from '../settings.js';
import { detectUnusualExpenses, overdueCustomers } from './core.js';
import { addDays, istStartOfDay } from '../../utils/time.js';

const ev = (tool, args, rowCount) => ({ tool, args, asOf: new Date().toISOString(), source: 'postgres', rowCount });
const periodOf = (a) => resolveRange({ date_range: a.period || 'today' });

export const toolImpl = {
  async sales_summary(ctx, a) {
    const r = periodOf(a); const t = await periodTotals(ctx.businessId, r.from, r.to);
    return { data: { sales: t.sales, salesCount: t.salesCount }, evidence: ev('sales_summary', { period: r.key }, t.salesCount) };
  },
  async expense_summary(ctx, a) {
    const r = periodOf(a);
    const [t, groups] = await Promise.all([
      periodTotals(ctx.businessId, r.from, r.to),
      prisma.expense.groupBy({ by: ['category'], where: { businessId: ctx.businessId, date: { gte: r.from, lt: r.to } }, _sum: { amount: true } }),
    ]);
    const byCategory = groups.map((g) => ({ category: g.category, total: g._sum.amount.toString() })).filter((g) => Number(g.total) > 0).sort((x, y) => Number(y.total) - Number(x.total));
    return { data: { expenses: t.expenses, expenseCount: t.expenseCount, byCategory }, evidence: ev('expense_summary', { period: r.key }, t.expenseCount) };
  },
  async business_summary(ctx, a) {
    const r = periodOf(a); const t = await periodTotals(ctx.businessId, r.from, r.to);
    return { data: { sales: t.sales, expenses: t.expenses, estimatedProfit: t.estimatedProfit, creditGiven: t.creditGiven, repayments: t.repayments }, evidence: ev('business_summary', { period: r.key }, t.transactionCount) };
  },
  async top_products(ctx, a) {
    const r = periodOf(a); const limit = Math.min(10, a.limit || 5);
    const groups = await prisma.sale.groupBy({ by: ['productId'], where: { businessId: ctx.businessId, date: { gte: r.from, lt: r.to }, productId: { not: null } }, _sum: { amount: true }, orderBy: { _sum: { amount: 'desc' } }, take: limit });
    const prods = await prisma.product.findMany({ where: { businessId: ctx.businessId, id: { in: groups.map((g) => g.productId) } }, select: { id: true, name: true } });
    const name = new Map(prods.map((p) => [p.id, p.name]));
    const items = groups.map((g) => ({ name: name.get(g.productId) || '?', total: g._sum.amount.toString() })).filter((i) => Number(i.total) > 0);
    return { data: { items }, evidence: ev('top_products', { period: r.key, limit }, items.length) };
  },
  async top_udhaar(ctx, a) {
    const limit = Math.min(10, a.limit || 5);
    const { items } = await listCustomers(ctx.businessId, { filter: 'pending', sort: 'outstanding', pageSize: limit });
    return { data: { items: items.map((c) => ({ name: c.name, outstanding: c.outstanding })) }, evidence: ev('top_udhaar', { limit }, items.length) };
  },
  async outstanding_total(ctx) {
    const [total, pending] = await Promise.all([totalOutstanding(ctx.businessId), listCustomers(ctx.businessId, { filter: 'pending', pageSize: 1 })]);
    return { data: { total: total.toString(), customers: pending.total }, evidence: ev('outstanding_total', {}, pending.total) };
  },
  async overdue_customers(ctx, a) {
    const s = await getSettings(ctx.businessId);
    const { items } = await listCustomers(ctx.businessId, { filter: 'pending', sort: 'outstanding', pageSize: 200 });
    const od = overdueCustomers(items, new Date(), s.overdueDays).slice(0, Math.min(10, a.limit || 5));
    return { data: { items: od }, evidence: ev('overdue_customers', { overdueDays: s.overdueDays }, od.length) };
  },
  async low_stock(ctx) {
    const r = await lowStock(ctx.businessId); const items = (Array.isArray(r) ? r : r.items).slice(0, 10);
    return { data: { items: items.map((p) => ({ name: p.name, quantity: String(p.quantity), unit: p.unit })) }, evidence: ev('low_stock', {}, items.length) };
  },
  async unusual_expenses(ctx) {
    const s = await getSettings(ctx.businessId);
    const from = addDays(istStartOfDay(), -15);
    const rows = await prisma.expense.findMany({ where: { businessId: ctx.businessId, date: { gte: from }, amount: { gt: 0 }, reversedAt: null }, select: { date: true, amount: true, category: true }, take: 5000 });
    const items = detectUnusualExpenses(rows.map((r) => ({ ...r, amount: r.amount.toString() })), new Date(), { multiplier: s.unusualExpenseMultiplier, minAmount: s.unusualExpenseMin });
    return { data: { items }, evidence: ev('unusual_expenses', { multiplier: s.unusualExpenseMultiplier }, items.length) };
  },
};

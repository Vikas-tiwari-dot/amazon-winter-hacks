import { prisma } from '../config/prisma.js';
import { D } from '../utils/money.js';

const dateWhere = (from, to) => (from || to ? { date: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {});
const page = (p = 1, size = 50) => ({ skip: (p - 1) * size, take: size });
const status = (r, rev) => (r.reversedAt ? 'REVERSED' : rev ? 'REVERSAL' : 'EXECUTED');

export async function listSales(businessId, q) {
  const where = {
    businessId, ...dateWhere(q.from, q.to),
    ...(q.productId ? { productId: q.productId } : {}), ...(q.paymentMode ? { paymentMode: q.paymentMode } : {}),
    ...(q.search ? { OR: [{ productName: { contains: q.search, mode: 'insensitive' } }, { note: { contains: q.search, mode: 'insensitive' } }] } : {}),
  };
  const [items, total, sum] = await Promise.all([
    prisma.sale.findMany({ where, orderBy: { date: 'desc' }, ...page(q.page, q.pageSize), include: { customer: { select: { name: true } } } }),
    prisma.sale.count({ where }),
    prisma.sale.aggregate({ where, _sum: { amount: true } }),
  ]);
  return { items: items.map((s) => ({ ...s, status: status(s, !!s.reversalOfId) })), total, page: q.page, pageSize: q.pageSize, totalAmount: D(sum._sum.amount).toString() };
}

export async function listExpenses(businessId, q) {
  const where = {
    businessId, ...dateWhere(q.from, q.to), ...(q.category ? { category: q.category } : {}),
    ...(q.search ? { OR: [{ description: { contains: q.search, mode: 'insensitive' } }, { category: { contains: q.search, mode: 'insensitive' } }] } : {}),
  };
  const [items, total, sum] = await Promise.all([
    prisma.expense.findMany({ where, orderBy: { date: 'desc' }, ...page(q.page, q.pageSize) }),
    prisma.expense.count({ where }),
    prisma.expense.aggregate({ where, _sum: { amount: true } }),
  ]);
  return { items: items.map((e) => ({ ...e, status: status(e, !!e.reversalOfId) })), total, page: q.page, pageSize: q.pageSize, totalAmount: D(sum._sum.amount).toString() };
}

export async function listCredits(businessId, q) {
  const where = { businessId, ...dateWhere(q.from, q.to), ...(q.customerId ? { customerId: q.customerId } : {}), ...(q.kind ? { kind: q.kind } : {}) };
  const [items, total] = await Promise.all([
    prisma.creditTransaction.findMany({ where, orderBy: { date: 'desc' }, ...page(q.page, q.pageSize), include: { customer: { select: { name: true } } } }),
    prisma.creditTransaction.count({ where }),
  ]);
  return { items: items.map((c) => ({ ...c, status: status(c, c.kind === 'REVERSAL') })), total, page: q.page, pageSize: q.pageSize };
}

export async function listMovements(businessId, productId, q) {
  const where = { businessId, productId };
  const [items, total] = await Promise.all([
    prisma.stockMovement.findMany({ where, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], ...page(q.page, q.pageSize) }),
    prisma.stockMovement.count({ where }),
  ]);
  return { items: items.map((m) => ({ ...m, status: status(m, !!m.reversalOfId) })), total, page: q.page, pageSize: q.pageSize };
}

export const DEFAULT_CATEGORIES = ['Electricity', 'Rent', 'Transport', 'Purchase of goods', 'Salary', 'Maintenance', 'Other'];

export async function listCategories(businessId) {
  const custom = await prisma.category.findMany({ where: { businessId }, orderBy: { name: 'asc' } });
  return { defaults: DEFAULT_CATEGORIES, custom };
}

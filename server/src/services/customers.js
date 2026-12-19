import { prisma } from '../config/prisma.js';
import { guardedTx } from '../gateway/core.js';
import { D, inr, toNum } from '../utils/money.js';
import { fmtDate } from '../utils/time.js';
import { conflict, notFound, badRequest } from '../middleware/errorHandler.js';
import { normalizeName } from '../ai/matching.js';
import { audit } from './audit.js';
import { getCustomer } from './ops.js';
import { getSettings } from './settings.js';
import { DEFAULT_REMINDER } from './messages.js';

// Per-customer totals for many customers in 2 queries.
export async function customerTotals(businessId, db = prisma) {
  const [bal, kinds] = await Promise.all([
    db.creditTransaction.groupBy({ by: ['customerId'], where: { businessId }, _sum: { delta: true }, _max: { date: true } }),
    db.creditTransaction.groupBy({
      by: ['customerId', 'kind'], where: { businessId, reversedAt: null, kind: { in: ['CREDIT', 'REPAYMENT'] } }, _sum: { amount: true },
    }),
  ]);
  const map = new Map();
  for (const b of bal) map.set(b.customerId, { outstanding: D(b._sum.delta), totalCredit: D(0), totalRepayment: D(0), lastTransactionAt: b._max.date });
  for (const k of kinds) {
    const m = map.get(k.customerId);
    if (!m) continue;
    if (k.kind === 'CREDIT') m.totalCredit = D(k._sum.amount);
    else m.totalRepayment = D(k._sum.amount);
  }
  return map;
}

const EMPTY = () => ({ outstanding: D(0), totalCredit: D(0), totalRepayment: D(0), lastTransactionAt: null });

export function serializeCustomer(c, t = EMPTY()) {
  return {
    ...c,
    outstanding: t.outstanding.toString(), totalCredit: t.totalCredit.toString(), totalRepayment: t.totalRepayment.toString(),
    lastTransactionAt: t.lastTransactionAt,
    overdue: Boolean(c.promisedDate && t.outstanding.gt(0) && new Date(c.promisedDate) < new Date()),
  };
}

export async function listCustomers(businessId, { search, sort = 'name', filter, archived = false, page = 1, pageSize = 50 }) {
  const customers = await prisma.customer.findMany({ where: { businessId, archived } });
  const totals = await customerTotals(businessId);
  const q = search ? normalizeName(search) : '';
  let rows = customers.map((c) => serializeCustomer(c, totals.get(c.id)));
  if (q) rows = rows.filter((r) => r.normalizedName.includes(q) || (r.phone || '').includes(search.trim()));
  if (filter === 'pending') rows = rows.filter((r) => D(r.outstanding).gt(0));
  if (filter === 'overdue') rows = rows.filter((r) => r.overdue);
  const sorters = {
    name: (a, b) => a.name.localeCompare(b.name),
    outstanding: (a, b) => D(b.outstanding).cmp(D(a.outstanding)),
    recent: (a, b) => new Date(b.lastTransactionAt || b.createdAt) - new Date(a.lastTransactionAt || a.createdAt),
  };
  rows.sort(sorters[sort] || sorters.name);
  const total = rows.length;
  return { items: rows.slice((page - 1) * pageSize, page * pageSize), total, page, pageSize };
}

export async function getCustomerDetail(businessId, id) {
  const c = await getCustomer(prisma, businessId, id, { allowArchived: true });
  const totals = await customerTotals(businessId);
  return serializeCustomer(c, totals.get(id));
}

export async function updateCustomer(ctx, id, d) {
  return guardedTx(ctx, {}, async (tx) => {
    const before = await getCustomer(tx, ctx.businessId, id, { allowArchived: true });
    const data = {};
    if (d.name !== undefined) {
      const normalizedName = normalizeName(d.name);
      if (!normalizedName) throw badRequest('Naam sahi nahi hai.', 'NAME_INVALID');
      const dup = await tx.customer.findFirst({ where: { businessId: ctx.businessId, normalizedName, NOT: { id } } });
      if (dup) throw conflict(`"${dup.name}" naam ka customer pehle se hai.`, 'CUSTOMER_EXISTS');
      data.name = d.name.trim();
      data.normalizedName = normalizedName;
    }
    for (const k of ['phone', 'notes', 'archived']) if (d[k] !== undefined) data[k] = d[k];
    if (d.creditLimit !== undefined) data.creditLimit = d.creditLimit === null ? null : D(d.creditLimit).toString();
    if (d.promisedDate !== undefined) data.promisedDate = d.promisedDate ? new Date(d.promisedDate) : null;
    const after = await tx.customer.update({ where: { id }, data });
    await audit(tx, ctx, { entity: 'Customer', entityId: id, action: 'UPDATE', before, after });
    return after;
  });
}

// Delete is blocked when history exists; the user is offered archive instead.
export async function deleteCustomer(ctx, id) {
  return guardedTx(ctx, {}, async (tx) => {
    const c = await getCustomer(tx, ctx.businessId, id, { allowArchived: true });
    const [credits, sales] = await Promise.all([
      tx.creditTransaction.count({ where: { businessId: ctx.businessId, customerId: id } }),
      tx.sale.count({ where: { businessId: ctx.businessId, customerId: id } }),
    ]);
    if (credits || sales) {
      throw conflict('Is customer ka hisaab (history) maujood hai, isliye delete nahi ho sakta. Archive kar dein.', 'HAS_HISTORY', { archiveInstead: true });
    }
    await tx.customer.delete({ where: { id } });
    await audit(tx, ctx, { entity: 'Customer', entityId: id, action: 'DELETE', before: c });
    return { deleted: true };
  });
}

export async function getLedger(businessId, id) {
  const c = await getCustomerDetail(businessId, id);
  const txs = await prisma.creditTransaction.findMany({ where: { businessId, customerId: id }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });
  let running = D(0);
  const rows = txs.map((t) => {
    running = running.plus(D(t.delta));
    return {
      id: t.id, date: t.date, kind: t.kind, amount: t.amount, delta: t.delta, balance: running.toString(), note: t.note,
      source: t.source, reversed: Boolean(t.reversedAt), isDemo: t.isDemo,
      status: t.reversedAt ? 'REVERSED' : t.kind === 'REVERSAL' ? 'REVERSAL' : 'EXECUTED',
    };
  });
  return { customer: c, summary: { totalCredit: c.totalCredit, totalRepayment: c.totalRepayment, outstanding: c.outstanding }, rows };
}

export async function buildReminder(businessId, id, lang) {
  const [c, biz, settings] = await Promise.all([
    getCustomerDetail(businessId, id),
    prisma.business.findUnique({ where: { id: businessId } }),
    getSettings(businessId),
  ]);
  if (D(c.outstanding).lte(0)) throw conflict(`${c.name} ka koi udhaar baaki nahi hai.`, 'NO_DUES');
  const language = lang || settings.language || 'hinglish';
  const template = settings.reminderTemplate?.trim() || DEFAULT_REMINDER[language] || DEFAULT_REMINDER.hinglish;
  const text = template.replaceAll('{name}', c.name).replaceAll('{amount}', inr(c.outstanding)).replaceAll('{shop}', biz.name);
  let link = null;
  if (c.phone) {
    const digits = c.phone.replace(/\D/g, '');
    const num = digits.length === 10 ? `91${digits}` : digits.replace(/^0+/, '');
    link = `https://wa.me/${num}?text=${encodeURIComponent(text)}`; // opened by the user; never sent automatically
  }
  return { customerId: c.id, name: c.name, outstanding: c.outstanding, language, text, whatsappLink: link, hasPhone: Boolean(c.phone) };
}

export const ledgerText = (l, shop) =>
  [
    `${shop} - Khata: ${l.customer.name}`,
    ...l.rows.map((r) => `${fmtDate(r.date)}  ${r.kind.padEnd(9)} ${inr(r.amount).padStart(10)}  Baaki ${inr(r.balance)}${r.reversed ? ' (undo)' : ''}`),
    `Kul udhaar ${inr(l.summary.totalCredit)} | Wapas ${inr(l.summary.totalRepayment)} | Baaki ${inr(l.summary.outstanding)}`,
  ].join('\n');

export { toNum };

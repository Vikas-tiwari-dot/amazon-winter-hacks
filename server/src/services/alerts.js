// Proactive alerts: thin DB layer over the pure rules in alertRules.js. Duplicate prevention is enforced by the database
// (UNIQUE(businessId, dedupeKey) + INSERT ... ON CONFLICT DO NOTHING), so concurrent or repeated runs can never double-notify.
import { prisma } from '../config/prisma.js';
import { getSettings } from './settings.js';
import { toolImpl } from './advisor/tools.js';
import { dueTypes, buildAlertCandidates } from './alertRules.js';

async function gather(businessId, due) {
  const ctx = { businessId }; // system context: read-only tools never need a user
  const need = (t) => due.includes(t);
  const [low, over, unusual, today, week, outstanding, top] = await Promise.all([
    need('low_stock') ? toolImpl.low_stock(ctx, {}) : null,
    need('overdue') ? toolImpl.overdue_customers(ctx, { limit: 10 }) : null,
    need('unusual_expense') ? toolImpl.unusual_expenses(ctx, {}) : null,
    need('daily_summary') ? toolImpl.business_summary(ctx, { period: 'today' }) : null,
    need('weekly_summary') ? toolImpl.business_summary(ctx, { period: 'this_week' }) : null,
    need('udhaar_reminder') ? toolImpl.outstanding_total(ctx, {}) : null,
    need('udhaar_reminder') ? toolImpl.top_udhaar(ctx, { limit: 3 }) : null,
  ]);
  const todaySales = need('daily_summary') ? (await toolImpl.sales_summary(ctx, { period: 'today' })).data : null;
  return {
    lowStock: low ? (await prisma.product.findMany({ where: { businessId, archived: false, name: { in: low.data.items.map((i) => i.name) } }, select: { id: true, name: true } })).map((p) => ({ ...p, ...low.data.items.find((i) => i.name === p.name) })) : [],
    overdue: over?.data.items ?? [], unusual: unusual?.data.items ?? [],
    today: today ? { ...today.data, salesCount: todaySales.salesCount } : null, week: week?.data ?? null,
    outstanding: outstanding?.data ?? null, top: top?.data.items ?? [],
  };
}

export async function runChecksForBusiness(businessId, { now = new Date(), force = false } = {}) {
  const settings = await getSettings(businessId);
  const due = dueTypes(now, settings, { force });
  const data = await gather(businessId, due);
  const candidates = buildAlertCandidates({ now, language: settings.language, due, data });
  if (!candidates.length) return { due, candidates: 0, created: 0 };
  const r = await prisma.notification.createMany({ data: candidates.map((c) => ({ businessId, ...c, data: c.data ?? undefined })), skipDuplicates: true });
  return { due, candidates: candidates.length, created: r.count };
}

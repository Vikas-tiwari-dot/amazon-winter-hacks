import { z } from 'zod';
import { prisma } from '../config/prisma.js';
import { guardedTx } from '../gateway/core.js';
import { audit } from './audit.js';

export const SETTINGS_DEFAULTS = {
  confirmThreshold: 10000, // extra confirmation above this amount (Rs)
  staffTxnLimit: 5000, // STAFF role: max single transaction (Rs); 0 = no limit. Owner override.
  voiceApprovalMax: 2000, // voice "haan" may approve up to this (Rs); above it a manual tap is required; 0 = voice approval off
  stepUpThreshold: 100000, // password re-entry at/above this (Rs); 0 = off
  alertLowStock: true, alertOverdue: true, alertDailySummary: true, alertUnusualExpense: true,
  overdueDays: 15, // no promised date: a balance with no activity for this many days is overdue
  dailySummaryHour: 20, // IST hour for the daily (and Sunday weekly) summary
  unusualExpenseMultiplier: 2, unusualExpenseMin: 500,
  creditLimitMode: 'WARN', // WARN (default, existing behaviour) | BLOCK a credit that would exceed the customer's limit
  lowStockDefault: 10,
  language: 'hinglish', // voice reply language: hi | hinglish | en
  uiLanguage: 'hinglish',
  speechRate: 1,
  spokenReplies: true,
  handsFree: false,
  voiceName: null,
  reminderTemplate: '',
};

export const settingsSchema = z
  .object({
    confirmThreshold: z.number().positive().max(10_000_000),
    staffTxnLimit: z.number().min(0).max(10_000_000),
    voiceApprovalMax: z.number().min(0).max(10_000_000),
    stepUpThreshold: z.number().min(0).max(100_000_000),
    creditLimitMode: z.enum(['WARN', 'BLOCK']),
    alertLowStock: z.boolean(), alertOverdue: z.boolean(), alertDailySummary: z.boolean(), alertUnusualExpense: z.boolean(),
    overdueDays: z.number().int().min(1).max(365), dailySummaryHour: z.number().int().min(0).max(23),
    unusualExpenseMultiplier: z.number().min(1.2).max(20), unusualExpenseMin: z.number().min(0).max(10_000_000),
    lowStockDefault: z.number().min(0).max(100000),
    language: z.enum(['hi', 'hinglish', 'en']),
    uiLanguage: z.enum(['hi', 'hinglish', 'en']),
    speechRate: z.number().min(0.5).max(1.5),
    spokenReplies: z.boolean(),
    handsFree: z.boolean(),
    voiceName: z.string().max(120).nullable(),
    reminderTemplate: z.string().max(600),
  })
  .partial()
  .strict();

export async function getSettings(businessId, db = prisma) {
  const b = await db.business.findUnique({ where: { id: businessId }, select: { settings: true } });
  return { ...SETTINGS_DEFAULTS, ...(b?.settings || {}) };
}

// Settings changes are audited (before/after) and run inside the gateway. Threshold-type keys need OWNER (enforced by the route).
export async function updateSettings(ctx, patch) {
  return guardedTx(ctx, { allowWhenDisabled: true }, async (tx) => {
    const current = await getSettings(ctx.businessId, tx);
    const next = { ...current, ...patch };
    await tx.business.update({ where: { id: ctx.businessId }, data: { settings: next, language: next.language } });
    await audit(tx, ctx, { entity: 'Settings', entityId: ctx.businessId, action: 'UPDATE', before: current, after: next });
    return next;
  });
}

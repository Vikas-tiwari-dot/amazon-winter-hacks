// Pending actions: nothing the voice assistant understands is saved until a PendingAction is confirmed.
// SARATHI 2.0: every confirmation is bound to an HMAC over the exact intent, executes ONLY from the verified canonical
// bytes, runs inside the Safe Write Gateway (business lock + kill switch + chained audit) and is verified before success.
import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { D, inr, fmtQty } from '../utils/money.js';
import { AppError, conflict, notFound, badRequest, forbidden } from '../middleware/errorHandler.js';
import { normalizeText } from '../ai/normalizer.js';
import { logger } from '../utils/logger.js';
import {
  addCredit, addExpense, addRepayment, createCustomer, createProduct, createSale, moveStock, undoTransaction,
  checkAmount, checkQty, getCustomer, getProduct, customerBalance,
} from './ops.js';
import { getSettings } from './settings.js';
import { msg } from './messages.js';
import { guardedTx, dbNow } from '../gateway/core.js';
import { buildEnvelope, sealEnvelope, verifySeal, openEnvelope } from '../gateway/intent.js';
import { evaluateApproval, requiresStepUp } from '../gateway/policy.js';
import { can, permissionsForIntent } from '../gateway/permissions.js';
import { recordSecurityEvent, countRecentEvents } from './securityEvents.js';
import { verifyStepUp } from './auth.js';

export const PENDING_TTL_MS = 2 * 60 * 1000;
const DUP_WINDOW_MS = 60 * 1000;
const WRITE_WITH_AMOUNT = ['ADD_SALE', 'ADD_EXPENSE', 'ADD_CREDIT', 'RECORD_REPAYMENT'];

export const titleCase = (s) => String(s).trim().replace(/\S+/g, (w) => (/^[a-z]/i.test(w) ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w));

export const signatureOf = (p) =>
  [p.intent, p.customerId || p.customerName || '', p.productId || p.productName || '', p.amount ?? '', p.quantity ?? '', p.category || '', p.undo?.id || ''].join('|');

export function describe(lang, p) {
  const amt = p.amount != null ? inr(p.amount) : '';
  const qty = p.quantity != null ? `${fmtQty(p.quantity)}${p.unit ? ` ${p.unit}` : ''}` : '';
  switch (p.intent) {
    case 'ADD_CREDIT': return msg(lang, p.createCustomer ? 'q_credit_new' : 'q_credit', { name: p.customerName, amt });
    case 'RECORD_REPAYMENT': return msg(lang, 'q_repay', { name: p.customerName, amt });
    case 'ADD_SALE': return msg(lang, 'q_sale', { amt, prod: p.productName });
    case 'ADD_EXPENSE': return msg(lang, 'q_expense', { amt, cat: p.category || 'Other' });
    case 'ADD_STOCK': return msg(lang, p.createProduct ? 'q_stock_in_new' : 'q_stock_in', { prod: p.productName, qty });
    case 'REMOVE_STOCK': return msg(lang, 'q_stock_out', { prod: p.productName, qty });
    case 'UPDATE_STOCK': return msg(lang, 'q_stock_set', { prod: p.productName, qty });
    case 'UNDO': return msg(lang, 'q_undo', { what: p.undo?.what });
    default: return '';
  }
}

export const pendingView = (p) => ({
  id: p.id, type: p.type, status: p.status, summary: p.summary, payload: p.payload, expiresAt: p.expiresAt,
  requiresExtraConfirm: p.requiresExtraConfirm, duplicateWarning: p.duplicateWarning, executedAt: p.executedAt,
  result: p.result, failureReason: p.failureReason, createdAt: p.createdAt,
  payloadHash: p.payloadHash ?? null, rev: p.rev ?? 1, supersedesId: p.supersedesId ?? null,
  requiresStepUp: Boolean(p.approvalEvidence?.requiresStepUp),
});

export async function expireStale(businessId) {
  await prisma.pendingAction.updateMany({ where: { businessId, status: 'PENDING', expiresAt: { lt: new Date() } }, data: { status: 'EXPIRED' } });
}

export const getActivePending = (businessId, sessionId) =>
  prisma.pendingAction.findFirst({ where: { businessId, sessionId, status: 'PENDING', expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });

async function isDuplicate(businessId, sig) {
  const recent = await prisma.pendingAction.findMany({ where: { businessId, status: 'EXECUTED', executedAt: { gt: new Date(Date.now() - DUP_WINDOW_MS) } }, select: { payload: true } });
  return recent.some((r) => r.payload?.signature === sig);
}

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_.:-]{8,80}$/;
const EDIT_LIMIT = 5;

// Parameters that define the effect of an action = everything except display/transient fields.
function intentParamsOf(full) {
  // eslint-disable-next-line no-unused-vars
  const { intent, lang, signature, ...params } = full;
  return params;
}

async function insertPending(ctx, full, { sessionId, interactionId, idempotencyKey, fingerprint, supersedesId = null, rev = 1 }) {
  const settings = await getSettings(ctx.businessId);
  const envelope = buildEnvelope({ businessId: ctx.businessId, userId: ctx.userId, operation: full.intent, params: intentParamsOf(full) });
  const sealed = sealEnvelope(envelope);
  const key = idempotencyKey || crypto.randomUUID();
  const amount = envelope.params.amount;
  const hasAmount = WRITE_WITH_AMOUNT.includes(full.intent) && amount !== undefined;
  const now = await dbNow();
  return prisma.pendingAction.create({
    data: {
      businessId: ctx.businessId, userId: ctx.userId, sessionId: sessionId || null, interactionId: interactionId || null,
      type: full.intent, payload: full, summary: describe(full.lang, full), status: 'PENDING',
      expiresAt: new Date(now.getTime() + PENDING_TTL_MS), idempotencyKey: key,
      requiresExtraConfirm: hasAmount && D(amount).gt(D(settings.confirmThreshold)),
      duplicateWarning: await isDuplicate(ctx.businessId, full.signature),
      rev, supersedesId, payloadHash: sealed.hash, hashKeyId: sealed.kid, canonicalPayload: sealed.canonical,
      approvalEvidence: { fingerprint: fingerprint || sealed.hash, requiresStepUp: hasAmount && requiresStepUp(settings, amount) },
    },
  });
}

export async function createPending(ctx, { sessionId, interactionId, payload, lang, idempotencyKey, fingerprint }) {
  if (idempotencyKey && !IDEMPOTENCY_KEY_RE.test(idempotencyKey)) throw badRequest('Idempotency key sahi nahi hai.', 'IDEMPOTENCY_KEY_INVALID');
  const full = { ...payload, lang };
  full.signature = signatureOf(full);
  for (const perm of permissionsForIntent(full.intent, full)) {
    if (!can(ctx.role, perm)) throw forbidden('Aapko ye karne ki permission nahi hai.', 'FORBIDDEN_ROLE'); // refuse at propose time, not just at confirm
  }
  if (idempotencyKey) {
    const existing = await prisma.pendingAction.findUnique({ where: { businessId_userId_idempotencyKey: { businessId: ctx.businessId, userId: ctx.userId, idempotencyKey } } });
    if (existing) {
      const fp = existing.approvalEvidence?.fingerprint;
      const probe = sealEnvelope(buildEnvelope({ businessId: ctx.businessId, userId: ctx.userId, operation: full.intent, params: intentParamsOf(full) })).hash;
      // Same key + a different request must never hand back the old card as if it were the new one (B4).
      if (fp && fp !== (fingerprint || probe)) throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'Ye idempotency key pehle kisi aur request ke liye use ho chuki hai.');
      return existing; // retried request: never create a second action
    }
  }
  // only one live pending action per session: a new command supersedes the old one
  if (sessionId) {
    await prisma.pendingAction.updateMany({ where: { businessId: ctx.businessId, sessionId, status: 'PENDING' }, data: { status: 'CANCELLED', cancelReason: 'SUPERSEDED' } });
  }
  return insertPending(ctx, full, { sessionId, interactionId, idempotencyKey, fingerprint });
}

async function runPayload(tx, ctx, p) {
  switch (p.intent) {
    case 'ADD_SALE': {
      const r = await createSale(tx, ctx, { amount: p.amount, productId: p.productId, productName: p.productName, quantity: p.quantity, unit: p.unit, paymentMode: p.paymentMode, customerId: p.customerId, note: p.description, date: p.date });
      return { entity: 'Sale', id: r.sale.id, warnings: r.warnings };
    }
    case 'ADD_EXPENSE': {
      const r = await addExpense(tx, ctx, { amount: p.amount, category: p.category, description: p.description, date: p.date });
      return { entity: 'Expense', id: r.expense.id };
    }
    case 'ADD_CREDIT': {
      const customerId = p.createCustomer ? (await createCustomer(tx, ctx, { name: p.customerName })).id : p.customerId;
      const r = await addCredit(tx, ctx, { customerId, amount: p.amount, note: p.description, date: p.date });
      return { entity: 'CreditTransaction', id: r.credit.id, outstanding: r.outstanding.toString(), warnings: r.warnings };
    }
    case 'RECORD_REPAYMENT': {
      const r = await addRepayment(tx, ctx, { customerId: p.customerId, amount: p.amount, note: p.description, date: p.date });
      return { entity: 'CreditTransaction', id: r.credit.id, outstanding: r.outstanding.toString() };
    }
    case 'ADD_STOCK':
    case 'REMOVE_STOCK':
    case 'UPDATE_STOCK': {
      let productId = p.productId;
      if (p.createProduct) productId = (await createProduct(tx, ctx, { name: p.productName, unit: p.unit || 'piece', quantity: 0 })).id;
      const type = p.intent === 'ADD_STOCK' ? 'IN' : p.intent === 'REMOVE_STOCK' ? 'OUT' : 'ADJUST';
      const r = await moveStock(tx, ctx, {
        productId, type, quantity: p.quantity, newQuantity: p.quantity, date: p.date,
        reason: p.intent === 'ADD_STOCK' ? 'purchase' : p.intent === 'REMOVE_STOCK' ? (p.description === 'damage' ? 'damage' : 'sale') : 'correction',
      });
      return { entity: 'StockMovement', id: r.movement.id, stockAfter: r.after.toString(), unit: r.product.unit };
    }
    case 'UNDO': {
      const r = await undoTransaction(tx, ctx, p.undo.kind, p.undo.id);
      return { entity: 'Undo', id: r.reversalId };
    }
    default: throw badRequest('Ye action execute nahi ho sakta.', 'UNSUPPORTED_ACTION');
  }
}

export function doneMessage(lang, p, result) {
  const amt = p.amount != null ? inr(p.amount) : '';
  switch (p.intent) {
    case 'ADD_CREDIT': return msg(lang, 'done_credit', { name: p.customerName, amt });
    case 'RECORD_REPAYMENT': return msg(lang, 'done_repay', { name: p.customerName, amt, left: inr(result.outstanding) });
    case 'ADD_SALE': return msg(lang, 'done_sale', { amt });
    case 'ADD_EXPENSE': return msg(lang, 'done_expense', { amt });
    case 'ADD_STOCK': case 'REMOVE_STOCK': case 'UPDATE_STOCK':
      return msg(lang, 'done_stock', { prod: p.productName, qty: `${fmtQty(result.stockAfter)} ${result.unit || ''}`.trim() });
    case 'UNDO': return msg(lang, 'done_undo');
    default: return 'Ho gaya.';
  }
}


// Success is only reported after the committed-in-transaction rows are re-read and checked (never trust the write call alone).
async function verifySummary(tx, ctx, p, s) {
  const fail = () => new AppError(500, 'POST_VERIFY_FAILED', 'Save verify nahi ho paya, isliye kuch bhi save nahi kiya.');
  const biz = ctx.businessId;
  if (s.entity === 'Sale' || s.entity === 'Expense') {
    const row = await (s.entity === 'Sale' ? tx.sale : tx.expense).findFirst({ where: { id: s.id, businessId: biz } });
    if (!row || !D(row.amount).eq(D(p.amount))) throw fail();
  } else if (s.entity === 'CreditTransaction') {
    const row = await tx.creditTransaction.findFirst({ where: { id: s.id, businessId: biz } });
    if (!row) throw fail();
    if (s.outstanding !== undefined && !(await customerBalance(tx, biz, row.customerId)).eq(D(s.outstanding))) throw fail();
  } else if (s.entity === 'StockMovement') {
    const row = await tx.stockMovement.findFirst({ where: { id: s.id, businessId: biz } });
    const prod = row && (await tx.product.findFirst({ where: { id: row.productId, businessId: biz } }));
    if (!row || !prod || !D(prod.quantity).eq(D(s.stockAfter))) throw fail();
  } else if (s.entity === 'Undo') {
    const model = { sale: tx.sale, expense: tx.expense, credit: tx.creditTransaction, stock: tx.stockMovement }[p.undo?.kind];
    const rev = model && (await model.findFirst({ where: { businessId: biz, reversalOfId: p.undo.id } }));
    if (!rev) throw fail();
  } else throw fail();
}

// Maps a raw ops() return value to the compact summary stored on the PendingAction / used for verification.
export function summaryOf(operation, raw) {
  switch (operation) {
    case 'ADD_SALE': return { entity: 'Sale', id: raw.sale.id };
    case 'ADD_EXPENSE': return { entity: 'Expense', id: raw.expense.id };
    case 'ADD_CREDIT': case 'RECORD_REPAYMENT': return { entity: 'CreditTransaction', id: raw.credit.id, outstanding: raw.outstanding.toString() };
    case 'ADD_STOCK': case 'REMOVE_STOCK': case 'UPDATE_STOCK': return { entity: 'StockMovement', id: raw.movement.id, stockAfter: raw.after.toString() };
    case 'UNDO': return { entity: 'Undo', id: raw.reversalId };
    default: throw badRequest('Ye action execute nahi ho sakta.', 'UNSUPPORTED_ACTION');
  }
}

const reject = async (ctx, p, code, details = {}) => {
  await recordSecurityEvent({ businessId: ctx.businessId, userId: ctx.userId, type: 'APPROVAL_REJECTED', severity: 'WARN', details: { code, pendingId: p?.id, ...details }, requestId: ctx.requestId });
};
const parseConfirmAmount = (confirmAmount) => {
  if (confirmAmount === undefined || confirmAmount === null) return undefined;
  const typed = String(confirmAmount);
  // typed digits or a spoken amount ("das hazaar")
  return /^\s*[\d.,]+\s*$/.test(typed) ? typed.replaceAll(',', '') : normalizeText(typed).numberValues[0]?.toString();
};
const NO_FAILED_MARK = new Set(['ALREADY_EXECUTED', 'WRITES_DISABLED', 'BUSY_RETRY', 'AUDIT_NOT_INITIALIZED']);

// Executes exactly once. Safe against double taps / retries / races (atomic PENDING -> CONFIRMED claim that also checks
// the payload hash, revision and DB-clock expiry inside the business-locked transaction).
// opts: { channel: 'TAP'|'VOICE', payloadHash, confirmAmount, acknowledgeDuplicate, stepUpPassword, voice:{isConfirmPhrase, confidence} }
export async function executePending(ctx, id, opts = {}) {
  const { channel = 'TAP', payloadHash, confirmAmount, acknowledgeDuplicate = false, stepUpPassword, voice } = opts;
  if (await countRecentEvents({ userId: ctx.userId, types: ['APPROVAL_REJECTED'], sinceMs: 60_000 }) >= 10) {
    throw new AppError(429, 'TOO_MANY_REJECTIONS', 'Bahut zyada galat confirmations. Ek minute baad try karein.');
  }
  const p = await prisma.pendingAction.findFirst({ where: { id, businessId: ctx.businessId } });
  if (!p) throw notFound('Pending action nahi mila.', 'PENDING_NOT_FOUND');
  const lang = p.payload?.lang || 'hinglish';
  if (p.userId !== ctx.userId) { await reject(ctx, p, 'WRONG_USER'); throw forbidden('Ye action kisi aur ne banaya hai.', 'WRONG_USER'); }
  if (p.status === 'EXECUTED') {
    if (payloadHash && p.payloadHash && payloadHash !== p.payloadHash) throw conflict(msg(lang, 'already_done'), 'ALREADY_EXECUTED');
    return replayOf(p, lang); // same user retrying the same confirmation: return the stored result, write nothing
  }
  if (p.status === 'CONFIRMED') throw conflict(msg(lang, 'already_done'), 'ALREADY_EXECUTED');
  if (p.status === 'CANCELLED') throw conflict('Ye action cancel ho chuka hai.', 'ACTION_CANCELLED');
  if (p.status === 'FAILED') throw conflict(`Ye action fail ho chuka hai: ${p.failureReason || ''}`, 'ACTION_FAILED');
  const now = await dbNow();
  if (p.status === 'EXPIRED' || p.expiresAt < now) {
    await prisma.pendingAction.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'EXPIRED' } });
    throw new AppError(410, 'ACTION_EXPIRED', msg(lang, 'expired'));
  }

  // ---- integrity: the bytes we verify are the bytes we execute ----
  if (!p.payloadHash || !p.canonicalPayload || !p.hashKeyId) throw conflict('Ye purana action hai. Dobara bolein.', 'APPROVAL_STALE');
  if (!verifySeal(p.canonicalPayload, p.payloadHash, p.hashKeyId)) { await reject(ctx, p, 'TAMPERED'); throw conflict('Action ke saath chhedchhad mili. Kuch save nahi hua.', 'APPROVAL_TAMPERED'); }
  if (payloadHash !== undefined) {
    if (payloadHash !== p.payloadHash) { await reject(ctx, p, 'STALE_HASH'); throw conflict('Ye confirmation purani hai (action badal gaya). Naya card dekhkar confirm karein.', 'APPROVAL_STALE'); }
  } else if (env.APPROVAL_HASH_MODE === 'enforce') throw badRequest('payloadHash zaroori hai.', 'APPROVAL_HASH_REQUIRED');
  else if (env.APPROVAL_HASH_MODE === 'log') logger.warn({ pendingId: p.id }, 'confirm without payloadHash (APPROVAL_HASH_MODE=log)');
  const envl = openEnvelope(p.canonicalPayload);
  if (envl.businessId !== ctx.businessId || envl.userId !== p.userId) { await reject(ctx, p, 'ENVELOPE_MISMATCH'); throw conflict('Action ke saath chhedchhad mili. Kuch save nahi hua.', 'APPROVAL_TAMPERED'); }
  const params = envl.params;

  // ---- authorisation (role is current, from the DB) ----
  for (const perm of permissionsForIntent(envl.operation, params)) {
    if (!can(ctx.role, perm)) { await reject(ctx, p, 'FORBIDDEN_ROLE', { permission: perm }); throw forbidden('Aapko ye karne ki permission nahi hai.', 'FORBIDDEN_ROLE'); }
  }

  // ---- policy: typed-amount re-confirmation, step-up, voice rules, duplicate warning, staff ceiling ----
  const settings = await getSettings(ctx.businessId);
  const amount = params.amount;
  const needStepUp = amount !== undefined && requiresStepUp(settings, amount);
  const stepUpVerified = needStepUp && stepUpPassword ? await verifyStepUp(ctx, stepUpPassword) : false;
  const decision = evaluateApproval({
    channel, role: ctx.role, operation: envl.operation, amount, settings,
    row: { requiresExtraConfirm: p.requiresExtraConfirm, duplicateWarning: p.duplicateWarning },
    evidence: { confirmAmount: parseConfirmAmount(confirmAmount), acknowledgeDuplicate, stepUpVerified, stepUpAttempted: Boolean(stepUpPassword), voice },
  });
  if (!decision.ok) throw new AppError(decision.status, decision.code, decision.message, { ...(decision.extra || {}), needsTap: decision.needsTap || undefined });

  const vctx = { businessId: ctx.businessId, userId: ctx.userId, role: ctx.role, source: 'VOICE', requestId: ctx.requestId };
  const exec = { intent: envl.operation, lang, ...params }; // parameters come ONLY from the verified canonical bytes
  const evidence = JSON.stringify({ channel, extraConfirm: decision.extraConfirm, stepUp: decision.stepUp, voiceConfidence: channel === 'VOICE' ? voice?.confidence ?? null : null });
  try {
    const out = await guardedTx(ctx, {}, async (tx) => {
      const claimed = await tx.$executeRaw`
        UPDATE "PendingAction" SET "status" = 'CONFIRMED'::"PendingStatus", "channel" = ${channel}::"ApprovalChannel", "approvedById" = ${ctx.userId},
          "approvedAt" = (now() AT TIME ZONE 'UTC'), "approvalEvidence" = COALESCE("approvalEvidence", '{}'::jsonb) || ${evidence}::jsonb, "updatedAt" = (now() AT TIME ZONE 'UTC')
        WHERE "id" = ${id} AND "businessId" = ${ctx.businessId} AND "status" = 'PENDING'::"PendingStatus"
          AND "expiresAt" > (now() AT TIME ZONE 'UTC') AND "payloadHash" = ${p.payloadHash} AND "rev" = ${p.rev}`;
      if (claimed !== 1) {
        const cur = await tx.pendingAction.findFirst({ where: { id, businessId: ctx.businessId } });
        if (cur?.status === 'EXECUTED' && cur.userId === ctx.userId) return { replay: cur };
        if (cur?.status === 'PENDING' && cur.expiresAt <= (await dbNow(tx))) throw new AppError(410, 'ACTION_EXPIRED', msg(lang, 'expired'));
        throw conflict(msg(lang, 'already_done'), 'ALREADY_EXECUTED');
      }
      const res = await runPayload(tx, vctx, exec);
      await verifySummary(tx, vctx, exec, res);
      await tx.pendingAction.update({ where: { id }, data: { status: 'EXECUTED', executedAt: new Date(), result: res } });
      return { res };
    });
    if (out.replay) return replayOf(out.replay, lang);
    return { pending: pendingView(await prisma.pendingAction.findUnique({ where: { id } })), result: out.res, message: doneMessage(lang, exec, out.res) };
  } catch (e) {
    if (!(e instanceof AppError && NO_FAILED_MARK.has(e.code)) && !(e instanceof AppError && e.code === 'ACTION_EXPIRED')) {
      // the transaction rolled back, so nothing was saved; record why it failed
      await prisma.pendingAction.updateMany({ where: { id, businessId: ctx.businessId, status: 'PENDING' }, data: { status: 'FAILED', failureReason: String(e.message).slice(0, 300) } });
      logger.warn({ code: e.code, pendingId: id }, 'pending action failed');
    }
    throw e;
  }
}

function replayOf(p, lang) {
  const exec = { intent: p.type, lang, ...(p.canonicalPayload ? openEnvelope(p.canonicalPayload).params : p.payload) };
  return { pending: pendingView(p), result: p.result, message: doneMessage(lang, exec, p.result || {}), replay: true };
}

// ---------------- manual form submission (explicit intent, single step) ----------------
// A user pressing "Save" on a form composed every field themselves, so this is the FORM channel: no separate card,
// but the same hash/idempotency/RBAC/policy/lock/kill-switch/audit/verification pipeline. `run(tx, params, ctx)` returns the
// raw ops() value; `toData(raw)` builds the (unchanged) API response, which is stored so an idempotent replay is identical.
export async function executeForm(ctx, { operation, params, idempotencyKey, evidence = {}, run, toData }) {
  let key = idempotencyKey;
  if (key !== undefined && !IDEMPOTENCY_KEY_RE.test(key)) throw badRequest('Idempotency-Key sahi nahi hai.', 'IDEMPOTENCY_KEY_INVALID');
  if (!key) {
    if (env.IDEMPOTENCY_MODE === 'enforce') throw badRequest('Idempotency-Key header zaroori hai.', 'IDEMPOTENCY_KEY_REQUIRED');
    if (env.IDEMPOTENCY_MODE === 'log') logger.warn({ operation }, 'manual write without Idempotency-Key (IDEMPOTENCY_MODE=log)');
    key = crypto.randomUUID();
  }
  for (const perm of permissionsForIntent(operation, params)) {
    if (!can(ctx.role, perm)) throw forbidden('Aapko ye karne ki permission nahi hai.', 'FORBIDDEN_ROLE');
  }
  const sealed = sealEnvelope(buildEnvelope({ businessId: ctx.businessId, userId: ctx.userId, operation, params }));
  const canonicalParams = openEnvelope(sealed.canonical).params;
  const settings = await getSettings(ctx.businessId);
  const amount = canonicalParams.amount;
  const needStepUp = amount !== undefined && requiresStepUp(settings, amount);
  const stepUpVerified = needStepUp && evidence.stepUpPassword ? await verifyStepUp(ctx, evidence.stepUpPassword) : false;
  const decision = evaluateApproval({
    channel: 'FORM', role: ctx.role, operation, amount, settings, row: {},
    evidence: { confirmAmount: parseConfirmAmount(evidence.confirmAmount), stepUpVerified, stepUpAttempted: Boolean(evidence.stepUpPassword) },
  });
  if (!decision.ok) throw new AppError(decision.status, decision.code, decision.message, decision.extra);

  const fctx = { businessId: ctx.businessId, userId: ctx.userId, role: ctx.role, source: 'MANUAL', requestId: ctx.requestId };
  return guardedTx(ctx, {}, async (tx) => {
    const existing = await tx.pendingAction.findUnique({ where: { businessId_userId_idempotencyKey: { businessId: ctx.businessId, userId: ctx.userId, idempotencyKey: key } } });
    if (existing) {
      if (existing.payloadHash !== sealed.hash) throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'Ye idempotency key pehle kisi aur request ke liye use ho chuki hai.');
      if (existing.status === 'EXECUTED' && existing.result?.response !== undefined) return { data: existing.result.response, replay: true };
      throw conflict('Ye request abhi process ho rahi hai ya fail ho chuki hai. Naye se try karein.', 'REQUEST_IN_PROGRESS');
    }
    const row = await tx.pendingAction.create({
      data: {
        businessId: ctx.businessId, userId: ctx.userId, type: operation, payload: canonicalParams, summary: operation, status: 'CONFIRMED',
        expiresAt: new Date(Date.now() + PENDING_TTL_MS), idempotencyKey: key, requiresExtraConfirm: Boolean(decision.extraConfirm),
        duplicateWarning: false, rev: 1, payloadHash: sealed.hash, hashKeyId: sealed.kid, canonicalPayload: sealed.canonical,
        channel: 'FORM', approvedById: ctx.userId, approvedAt: new Date(),
        approvalEvidence: { fingerprint: sealed.hash, channel: 'FORM', extraConfirm: Boolean(decision.extraConfirm), stepUp: Boolean(decision.stepUp) },
      },
    });
    const raw = await run(tx, openEnvelope(sealed.canonical).params, fctx); // parameters from the verified bytes only
    const summary = summaryOf(operation, raw);
    await verifySummary(tx, fctx, canonicalParams, summary);
    const data = toData(raw);
    await tx.pendingAction.update({ where: { id: row.id }, data: { status: 'EXECUTED', executedAt: new Date(), result: { ...summary, response: JSON.parse(JSON.stringify(data)) } } });
    return { data, replay: false };
  });
}

export async function cancelPending(ctx, id) {
  const p = await prisma.pendingAction.findFirst({ where: { id, businessId: ctx.businessId } });
  if (!p) throw notFound('Pending action nahi mila.', 'PENDING_NOT_FOUND');
  if (p.userId !== ctx.userId) throw forbidden('Ye action kisi aur ne banaya hai.', 'WRONG_USER');
  const claim = await prisma.pendingAction.updateMany({ where: { id, businessId: ctx.businessId, status: 'PENDING' }, data: { status: 'CANCELLED', cancelReason: 'USER' } });
  if (claim.count !== 1) {
    throw conflict(p.status === 'EXECUTED' ? 'Ye action pehle hi ho chuka hai, cancel nahi ho sakta.' : `Ye action ${p.status} hai.`, 'CANNOT_CANCEL');
  }
  return pendingView(await prisma.pendingAction.findUnique({ where: { id } }));
}

// Edit before confirming (from the confirmation card, or by voice "nahi 600"). An edit NEVER mutates the approved action:
// it atomically cancels the old one (SUPERSEDED) and creates a new one with a new id, new hash and a fresh expiry, so a
// stale card can never confirm the edited values (A2).
export async function editPending(ctx, id, patch) {
  const p = await prisma.pendingAction.findFirst({ where: { id, businessId: ctx.businessId } });
  if (!p) throw notFound('Pending action nahi mila.', 'PENDING_NOT_FOUND');
  if (p.userId !== ctx.userId) throw forbidden('Ye action kisi aur ne banaya hai.', 'WRONG_USER');
  if (p.status !== 'PENDING' || p.expiresAt < (await dbNow())) throw conflict('Ye action ab edit nahi ho sakta (expire / complete).', 'NOT_EDITABLE');
  if (p.rev >= EDIT_LIMIT) throw conflict('Is action ko bahut baar badla ja chuka hai. Naye se bolein.', 'TOO_MANY_EDITS');
  const payload = { ...p.payload };
  if (patch.amount !== undefined) payload.amount = checkAmount(patch.amount).toString();
  if (patch.quantity !== undefined) payload.quantity = checkQty(patch.quantity).toString();
  if (patch.customerId) {
    const c = await getCustomer(prisma, ctx.businessId, patch.customerId);
    payload.customerId = c.id; payload.customerName = c.name; payload.createCustomer = false;
  }
  if (patch.productId) {
    const pr = await getProduct(prisma, ctx.businessId, patch.productId);
    payload.productId = pr.id; payload.productName = pr.name; payload.createProduct = false; payload.unit = payload.unit || pr.unit;
  }
  for (const k of ['date', 'category', 'description', 'paymentMode']) if (patch[k] !== undefined) payload[k] = patch[k];
  payload.signature = signatureOf(payload);
  const lang = payload.lang || 'hinglish';
  const claim = await prisma.pendingAction.updateMany({ where: { id, businessId: ctx.businessId, status: 'PENDING' }, data: { status: 'CANCELLED', cancelReason: 'SUPERSEDED' } });
  if (claim.count !== 1) throw conflict('Ye action ab edit nahi ho sakta (expire / complete).', 'NOT_EDITABLE');
  return insertPending(ctx, { ...payload, lang }, { sessionId: p.sessionId, interactionId: p.interactionId, supersedesId: p.id, rev: p.rev + 1 });
}

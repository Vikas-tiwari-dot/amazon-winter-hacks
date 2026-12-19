// Voice understanding: transcript -> (deterministic normalizer + control words) -> (Groq or rule fallback)
// -> validation -> entity resolution -> PendingAction. Nothing here writes money; only a confirmed
// PendingAction can (see pending.js).
import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { AppError } from '../middleware/errorHandler.js';
import { can } from '../gateway/permissions.js';
import { llmReady, getConfig } from '../integrations/registry.js';
import { D, inr, fmtQty, MAX_AMOUNT, MAX_QTY } from '../utils/money.js';
import { normalizeText, canonicalUnit } from '../ai/normalizer.js';
import { detectControl } from '../ai/control.js';
import { ruleParse, requiredFields, guessName } from '../ai/rules.js';
import { extractWithLlm, crossCheckAmount, InvalidLlmOutput } from '../ai/llmExtract.js';
import { LlmError } from '../ai/groqClient.js';
import { rankMatches, decideMatch } from '../ai/matching.js';
import { WRITE_INTENTS } from '../ai/intentSchema.js';
import { getSettings } from './settings.js';
import { msg, periodLabel } from './messages.js';
import { customerTotals } from './customers.js';
import { buildReminder } from './customers.js';
import { listProducts } from './products.js';
import {
  periodTotals, resolveRange, dueCustomers, summarySpeech,
} from './queries.js';
import { customerBalance, findLastUndoable } from './ops.js';
import {
  expireStale, getActivePending, createPending, executePending, cancelPending, editPending, pendingView, titleCase,
} from './pending.js';

const QUERY_INTENTS = ['GET_SALES', 'GET_EXPENSES', 'GET_PROFIT', 'GET_CUSTOMER_BALANCE', 'GET_ALL_DUES', 'GET_LOW_STOCK', 'GET_INVENTORY', 'GET_BUSINESS_SUMMARY', 'GET_REPAYMENTS', 'SEND_REMINDER'];
const DRAFT_TTL_MS = 5 * 60 * 1000;
const CUSTOMER_INTENTS = ['ADD_CREDIT', 'RECORD_REPAYMENT', 'GET_CUSTOMER_BALANCE', 'SEND_REMINDER'];

const res = (state, message, extra = {}) => ({ state, message, intent: null, pending: null, choices: null, data: null, needsTap: false, draft: null, extracted: null, ...extra });

async function getParsed(norm, text, known, context) {
  let source = 'rules';
  let tokens = 0;
  let parsed = null;
  if (llmReady() || process.env.SARATHI_FORCE_LLM === '1') {
    try {
      const r = await extractWithLlm({ transcript: text, norm, context });
      parsed = r.data; source = 'llm'; tokens = r.tokens;
    } catch (e) {
      if (!(e instanceof LlmError || e instanceof InvalidLlmOutput)) throw e;
      logger.warn({ kind: e.kind || 'invalid_output' }, 'LLM unavailable, using rule-based fallback');
      source = 'rules-fallback';
    }
  }
  if (!parsed) parsed = ruleParse({ norm, customers: known.customers.map((c) => c.name), products: known.products });
  // dates always come from the deterministic layer when it found one
  parsed = { ...parsed, date: norm.dates.date ?? parsed.date ?? null, date_range: norm.dates.range?.key ?? parsed.date_range ?? null };
  return { parsed, source, tokens };
}

function applyFollowUp(parsed, norm, last, customers) {
  if (!last || parsed.intent !== 'UNKNOWN' || !/\b(aur|wahi|bhi|also|same)\b/.test(norm.normalized)) return parsed;
  const name = guessName(norm, customers.map((c) => c.name));
  const out = { ...last, intent: last.intent, confidence: 0.7, missing_fields: [] };
  if (name && CUSTOMER_INTENTS.includes(last.intent)) out.customer_name = name;
  else if (!name) return parsed;
  if (!/\b(wahi|same)\b/.test(norm.normalized) && WRITE_INTENTS.includes(last.intent) && norm.numbers.length) out.amount = norm.numbers[0].value;
  return out;
}

const resolveName = (name, items) => decideMatch(rankMatches(name, items));
const needsChoice = (m) => m.status === 'AMBIGUOUS' || (m.status === 'FUZZY' && m.match.score < 0.9);

async function loadKnown(businessId) {
  const [customers, products, totals] = await Promise.all([
    prisma.customer.findMany({ where: { businessId, archived: false }, select: { id: true, name: true } }),
    prisma.product.findMany({ where: { businessId, archived: false }, select: { id: true, name: true, aliases: true, unit: true, sellingPrice: true, quantity: true, lowStockThreshold: true, purchasePrice: true } }),
    customerTotals(businessId),
  ]);
  return { customers, products, totals };
}

function periodFor(lang, parsed) {
  const r = resolveRange({ date: parsed.date, date_range: parsed.date_range });
  return { range: r, label: periodLabel(lang, r.key) };
}

// ---------------- read-only questions (answered immediately; they never need confirmation) ----------------
async function answerQuery(ctx, parsed, lang, known) {
  const b = ctx.businessId;
  if (['GET_EXPENSES', 'GET_PROFIT', 'GET_BUSINESS_SUMMARY'].includes(parsed.intent) && !can(ctx.role, 'report.read')) {
    return res('error', 'Is jaankari ko dekhne ki permission aapke role ko nahi hai.');
  }
  const { range, label } = periodFor(lang, parsed);
  switch (parsed.intent) {
    case 'GET_SALES': {
      const t = await periodTotals(b, range.from, range.to);
      return res('answer', msg(lang, 'sales_total', { period: label, amt: inr(t.sales), n: t.salesCount }), { data: can(ctx.role, 'report.read') ? t : { sales: t.sales, salesCount: t.salesCount } });
    }
    case 'GET_EXPENSES': {
      const t = await periodTotals(b, range.from, range.to);
      return res('answer', msg(lang, 'expenses_total', { period: label, amt: inr(t.expenses), n: t.expenseCount }), { data: t });
    }
    case 'GET_PROFIT': {
      const t = await periodTotals(b, range.from, range.to);
      return res('answer', msg(lang, 'profit', { period: label, amt: inr(t.estimatedProfit) }), { data: t });
    }
    case 'GET_BUSINESS_SUMMARY':
      return res('answer', await summarySpeech(b, lang, { date: parsed.date, date_range: parsed.date_range }));
    case 'GET_ALL_DUES': {
      const dues = await dueCustomers(b);
      if (!dues.length) return res('answer', msg(lang, 'no_dues'));
      const total = dues.reduce((a, c) => a.plus(D(c.outstanding)), D(0));
      return res('answer', msg(lang, 'all_dues', { top: dues[0].name, amt: inr(dues[0].outstanding), n: dues.length, total: inr(total) }),
        { data: dues.slice(0, 10).map((c) => ({ id: c.id, name: c.name, outstanding: c.outstanding })) });
    }
    case 'GET_LOW_STOCK': {
      const low = await listProducts(b, { filter: 'low' });
      if (!low.length) return res('answer', msg(lang, 'no_low_stock'));
      return res('answer', msg(lang, 'low_stock', { list: low.map((p) => `${p.name} (${fmtQty(p.quantity)} ${p.unit})`).join(', ') }), { data: low.map((p) => ({ id: p.id, name: p.name, quantity: p.quantity, unit: p.unit })) });
    }
    case 'GET_INVENTORY': {
      if (!parsed.product_name) {
        const all = await listProducts(b, {});
        return res('answer', msg(lang, 'inv_all', { n: all.length, low: all.filter((p) => p.low).length }));
      }
      const m = resolveName(parsed.product_name, known.products);
      if (m.status === 'NONE') return res('error', msg(lang, 'no_product', { name: parsed.product_name }));
      if (needsChoice(m)) return choiceResult(lang, 'product', m.matches, parsed, known);
      const p = (await listProducts(b, {})).find((x) => x.id === m.match.id);
      if (parsed.description === 'price') {
        return res('answer', p.sellingPrice ? msg(lang, 'inv_price', { prod: p.name, price: inr(p.sellingPrice), unit: p.unit }) : msg(lang, 'inv_no_price', { prod: p.name }));
      }
      return res('answer', msg(lang, 'inv_one', { prod: p.name, qty: fmtQty(p.quantity), unit: p.unit, low: p.low }), { data: { id: p.id, quantity: p.quantity, unit: p.unit, low: p.low } });
    }
    case 'GET_REPAYMENTS': {
      const rows = await prisma.creditTransaction.findMany({ where: { businessId: b, kind: 'REPAYMENT', reversedAt: null, date: { gte: range.from, lt: range.to } }, include: { customer: { select: { name: true } } } });
      if (!rows.length) return res('answer', msg(lang, 'no_repayments'));
      const total = rows.reduce((a, r) => a.plus(D(r.amount)), D(0));
      return res('answer', msg(lang, 'repayments', { list: rows.map((r) => `${r.customer.name} ${inr(r.amount)}`).join(', '), total: inr(total) }));
    }
    case 'GET_CUSTOMER_BALANCE':
    case 'SEND_REMINDER': {
      if (!parsed.customer_name) return needField(lang, parsed, ['customer_name']);
      const m = resolveName(parsed.customer_name, known.customers);
      if (m.status === 'NONE') return res('error', msg(lang, 'no_customer', { name: parsed.customer_name }));
      if (needsChoice(m)) return choiceResult(lang, 'customer', m.matches, parsed, known);
      const c = m.match;
      if (parsed.intent === 'SEND_REMINDER') {
        try {
          const rem = await buildReminder(b, c.id, lang);
          return res('answer', msg(lang, 'reminder', { name: c.name }), { data: { reminder: rem } });
        } catch (e) { return res('error', e.message); }
      }
      const t = known.totals.get(c.id);
      return res('answer', msg(lang, 'balance', { name: c.name, out: inr(t?.outstanding ?? 0), credit: inr(t?.totalCredit ?? 0), paid: inr(t?.totalRepayment ?? 0) }), { data: { id: c.id, outstanding: (t?.outstanding ?? D(0)).toString() } });
    }
    default: return res('error', msg(lang, 'not_understood'));
  }
}

function needField(lang, parsed, missing) {
  const key = { amount: 'need_amount', customer_name: 'need_customer', product_name: 'need_product', quantity: 'need_quantity' }[missing[0]];
  return res('needs_info', msg(lang, key), { draft: { stage: 'NEEDS_FIELD', parsed, missing }, intent: parsed.intent });
}

function choiceResult(lang, entity, matches, parsed, known) {
  const choices = matches.map((m) => ({ id: m.id, name: m.name, ...(entity === 'customer' ? { outstanding: (known.totals.get(m.id)?.outstanding ?? D(0)).toString() } : {}) }));
  const key = entity === 'customer' ? 'choose_customer' : 'choose_product';
  return res('needs_choice', msg(lang, key, { list: choices.map((c) => c.name).join(' / ') }), {
    choices, intent: parsed.intent, draft: { stage: 'NEEDS_CHOICE', entity, parsed, candidates: choices, allowNew: entity === 'customer' && parsed.intent === 'ADD_CREDIT' },
  });
}

// ---------------- write intents: validate, resolve entities, create PendingAction ----------------
async function planWrite(ctx, parsed, norm, lang, known, { sessionId, interactionId, idempotencyKey, forced = {} }) {
  const p = { ...parsed };
  const payload = {
    intent: p.intent, amount: null, quantity: null, unit: canonicalUnit(p.unit) || null, category: p.category || null,
    description: p.description || null, paymentMode: 'CASH', date: null,
  };

  // customer
  if (CUSTOMER_INTENTS.includes(p.intent) || (p.intent === 'ADD_SALE' && /\budhaar\b|\budhar\b/.test(norm.normalized) && p.customer_name)) {
    if (!p.customer_name && !forced.customerId) return needField(lang, p, ['customer_name']);
    if (forced.createCustomer) {
      payload.createCustomer = true;
      payload.customerName = titleCase(p.customer_name);
    } else {
      let customer = null;
      if (forced.customerId) customer = known.customers.find((c) => c.id === forced.customerId);
      else {
        const m = resolveName(p.customer_name, known.customers);
        if (m.status === 'NONE') {
          if (p.intent === 'ADD_CREDIT') {
            const name = titleCase(p.customer_name);
            return res('needs_choice', msg(lang, 'ask_new_customer', { name }), { intent: p.intent, draft: { stage: 'NEEDS_NEW', entity: 'customer', parsed: { ...p, customer_name: name } } });
          }
          return res('error', msg(lang, 'no_customer', { name: p.customer_name }), { intent: p.intent });
        }
        if (needsChoice(m)) return choiceResult(lang, 'customer', m.matches, p, known);
        customer = m.match;
      }
      payload.customerId = customer.id;
      payload.customerName = customer.name;
    }
    if (p.intent === 'ADD_SALE') payload.paymentMode = 'UDHAAR';
  }
  if (p.intent === 'ADD_SALE' && /\b(upi|online|phonepe|gpay|paytm)\b/.test(norm.normalized)) payload.paymentMode = 'UPI';

  // product
  const needsProduct = ['ADD_STOCK', 'REMOVE_STOCK', 'UPDATE_STOCK'].includes(p.intent);
  if (needsProduct && !p.product_name && !forced.productId) return needField(lang, p, ['product_name']);
  if (p.product_name || forced.productId) {
    if (forced.createProduct) {
      payload.createProduct = true;
      payload.productName = titleCase(p.product_name);
    } else {
      let prod = null;
      if (forced.productId) prod = known.products.find((x) => x.id === forced.productId);
      else {
        const m = resolveName(p.product_name, known.products);
        if (m.status === 'NONE') {
          if (p.intent === 'ADD_STOCK') {
            const name = titleCase(p.product_name);
            return res('needs_choice', msg(lang, 'ask_new_product', { name }), { intent: p.intent, draft: { stage: 'NEEDS_NEW', entity: 'product', parsed: { ...p, product_name: name } } });
          }
          if (needsProduct) return res('error', msg(lang, 'no_product', { name: p.product_name }), { intent: p.intent });
          payload.productName = p.product_name; // sale of an item that is not in inventory: keep the name only
        } else if (needsChoice(m)) return choiceResult(lang, 'product', m.matches, p, known);
        else prod = m.match;
      }
      if (prod) {
        const full = known.products.find((x) => x.id === prod.id);
        payload.productId = prod.id; payload.productName = prod.name; payload.unit = payload.unit || full?.unit || null;
      }
    }
  }

  // numbers
  const qty = p.quantity;
  if (qty != null) {
    if (D(qty).lte(0) || D(qty).gt(MAX_QTY)) return res('error', msg(lang, 'not_sure'), { intent: p.intent });
    payload.quantity = D(qty).toString();
  }
  let amount = p.amount;
  if (p.intent === 'ADD_SALE' && amount == null && payload.productId && qty != null) {
    const prod = known.products.find((x) => x.id === payload.productId);
    if (prod?.sellingPrice) amount = D(prod.sellingPrice).times(D(qty)).toNumber(); // derived from the saved selling price
  }
  if (amount != null) {
    if (D(amount).lte(0) || D(amount).gt(MAX_AMOUNT)) return res('error', msg(lang, 'not_sure'), { intent: p.intent });
    payload.amount = D(amount).toString();
  }
  const missing = requiredFields(p.intent).filter((f) => ({ amount: payload.amount, customer_name: payload.customerId || payload.customerName, product_name: payload.productId || payload.productName, quantity: payload.quantity }[f] == null));
  if (p.intent === 'ADD_SALE' && payload.amount == null) missing.push('amount');
  if (missing.length) return needField(lang, p, missing);

  // date (deterministic layer)
  const ymd = norm.dates.date ?? p.date;
  payload.date = ymd ? new Date(`${ymd}T12:00:00+05:30`).toISOString() : null;
  if (payload.date && new Date(payload.date) > new Date()) payload.date = null;

  // safety: repayment cannot exceed what is owed; stock out cannot exceed what exists
  if (p.intent === 'RECORD_REPAYMENT' && payload.customerId) {
    const bal = await customerBalance(prisma, ctx.businessId, payload.customerId);
    if (D(payload.amount).gt(bal)) return res('error', msg(lang, 'repay_too_much', { name: payload.customerName, out: inr(bal) }), { intent: p.intent });
  }
  if ((p.intent === 'REMOVE_STOCK') && payload.productId) {
    const prod = known.products.find((x) => x.id === payload.productId);
    if (D(payload.quantity).gt(D(prod.quantity))) return res('error', msg(lang, 'stock_low_for_sale', { prod: prod.name, have: `${fmtQty(prod.quantity)} ${prod.unit}` }), { intent: p.intent });
  }
  if (p.intent === 'ADD_EXPENSE' && !payload.category) payload.category = 'Other';

  const pending = await createPending(ctx, { sessionId, interactionId, payload, lang, idempotencyKey, fingerprint: crypto.createHash('sha256').update(norm.normalized).digest('hex') });
  return awaitingResult(lang, pending, p);
}

function awaitingResult(lang, pending, extracted) {
  let message = pending.summary;
  if (pending.duplicateWarning) message = `${msg(lang, 'dup_warn')} ${message}`;
  return res('awaiting_confirmation', message, { intent: pending.type, pending: pendingView(pending), extracted: extracted || null });
}

// Fill ONE missing slot from a short answer ("Kitne rupaye?" -> "paanch sau").
function fillDraft(draft, norm, known) {
  const parsed = { ...draft.parsed };
  const first = draft.missing?.[0];
  if (draft.stage === 'NEEDS_FIELD' && first) {
    if (first === 'amount') {
      const n = norm.numbers.find((x) => x.nearRs) || norm.numbers[0];
      if (!n) return null;
      parsed.amount = n.value;
    } else if (first === 'quantity') {
      const n = norm.numbers[0];
      if (!n) return null;
      parsed.quantity = n.value;
      if (n.unit && n.unit !== 'qty') parsed.unit = n.unit;
    } else if (first === 'customer_name' || first === 'product_name') {
      if (norm.numbers.length || norm.tokens.length > 4 || !norm.tokens.length) return null;
      parsed[first] = norm.original.trim().slice(0, 60);
    }
    return parsed;
  }
  if (draft.stage === 'NEEDS_AMOUNT_CHOICE') {
    const n = norm.numbers.find((x) => draft.candidates.includes(x.value)) || norm.numbers[0];
    if (!n) return null;
    return { ...parsed, amount: n.value, _amountChecked: true };
  }
  if (draft.stage === 'NEEDS_CHOICE') {
    const m = decideMatch(rankMatches(norm.original, draft.candidates));
    if (m.status === 'NONE' || m.status === 'AMBIGUOUS') return null;
    return { ...parsed, _forced: { entity: draft.entity, id: m.match.id } };
  }
  return null;
}

// ---------------- main entry ----------------
export async function understand(ctx, input) {
  const started = Date.now();
  const settings = await getSettings(ctx.businessId);
  const sessionId = input.sessionId || crypto.randomUUID();
  const text = String(input.text ?? '').trim();
  const norm = normalizeText(text);
  const lang = input.language || (norm.language === 'en' ? 'en' : settings.language) || 'hinglish';
  await expireStale(ctx.businessId);

  const [pending, lastInter, known] = await Promise.all([
    getActivePending(ctx.businessId, sessionId),
    prisma.voiceInteraction.findFirst({ where: { businessId: ctx.businessId, sessionId }, orderBy: { createdAt: 'desc' } }),
    loadKnown(ctx.businessId),
  ]);
  const draft = lastInter?.draft && Date.now() - new Date(lastInter.createdAt).getTime() < DRAFT_TTL_MS ? lastInter.draft : null;
  const lastExtracted = [...(await prisma.voiceInteraction.findMany({ where: { businessId: ctx.businessId, sessionId, intent: { not: null } }, orderBy: { createdAt: 'desc' }, take: 5 }))].map((i) => i.extracted).find((e) => e && e.intent && e.intent !== 'UNKNOWN') || null;

  let result;
  let tokens = 0;
  let source = 'rules';
  const interactionId = crypto.randomUUID();
  const planOpts = { sessionId, interactionId, idempotencyKey: input.idempotencyKey };

  try {
    // -1) Server speech recognition that is not confident: confirm the TRANSCRIPT with the user before acting on it.
    const heard = input.asrSource === 'server' && typeof input.asrConfidence === 'number' && input.asrConfidence < getConfig().stt.minConfidence;
    const unsure = heard && !input.selection && !detectControl(norm, { hasPending: Boolean(pending) }).type;
    const LOW = { hinglish: `Mujhe theek se sunai nahi diya: "${text}". Agar ye sahi hai to edit karke dobara bhejein, warna phir se bolein.`, hi: `मुझे ठीक से सुनाई नहीं दिया: "${text}"। अगर यह सही है तो एडिट करके दोबारा भेजें, वरना फिर से बोलें।`, en: `I did not hear that clearly: "${text}". If it is right, edit and resend; otherwise say it again.` };
    // 0) explicit UI selection (tap on a choice button)
    if (unsure) {
      result = res('info', LOW[lang] || LOW.hinglish, { data: { transcript: text, lowConfidence: true } });
    } else if (input.selection && draft?.stage === 'NEEDS_CHOICE') {
      const sel = input.selection;
      if (sel.createNew && draft.allowNew) result = await planWrite(ctx, draft.parsed, norm, lang, known, { ...planOpts, forced: { createCustomer: true } });
      else if (sel.id && draft.candidates.some((c) => c.id === sel.id)) {
        result = QUERY_INTENTS.includes(draft.parsed.intent)
          ? await answerQuery(ctx, { ...draft.parsed, ...(draft.entity === 'customer' ? { customer_name: draft.candidates.find((c) => c.id === sel.id).name } : { product_name: draft.candidates.find((c) => c.id === sel.id).name }) }, lang, known)
          : await planWrite(ctx, draft.parsed, norm, lang, known, { ...planOpts, forced: draft.entity === 'customer' ? { customerId: sel.id } : { productId: sel.id } });
      } else result = res('error', msg(lang, 'not_understood'));
    } else {
      const control = detectControl(norm, { hasPending: Boolean(pending) });
      const deleteRequest = /\b(delete|mita|mitao|hatao|hata do|remove)\b/.test(norm.normalized) && /\b(customer|product|naam|account|grahak)\b/.test(norm.normalized);

      if (deleteRequest) result = res('error', msg(lang, 'voice_no_delete'));
      else if (control.type === 'CONFIRM') {
        if (pending) {
          // Voice approval is conservative and fails closed: exact phrase + ASR confidence + under the voice cap + no extra
          // confirm / step-up / duplicate warning. Anything else needs a manual tap on the card (the server enforces this).
          const tapOnly = (message) => res('awaiting_confirmation', message, { needsTap: true, pending: pendingView(pending), intent: pending.type });
          if (input.expectedPayloadHash && pending.payloadHash && input.expectedPayloadHash !== pending.payloadHash) {
            result = tapOnly('Screen par purana card hai. Naya card dekhkar Confirm button dabayein.');
          } else if (!input.expectedPayloadHash && env.APPROVAL_HASH_MODE === 'enforce') {
            result = tapOnly('Confirm button dabayein.');
          } else {
            try {
              const done = await executePending(ctx, pending.id, { channel: input.inputMode === 'text' ? 'TAP' : 'VOICE', voice: { isConfirmPhrase: true, confidence: input.asrConfidence } }); // a typed "haan" is a keyboard action, a spoken one is held to the voice rules
              result = res('completed', done.message, { pending: done.pending, data: done.result, intent: pending.type });
            } catch (e) {
              if (!(e instanceof AppError && (e.extra?.needsTap || ['EXTRA_CONFIRM_REQUIRED', 'DUPLICATE_WARNING', 'STEP_UP_REQUIRED', 'STEP_UP_FAILED'].includes(e.code)))) throw e;
              const spoken = e.code === 'EXTRA_CONFIRM_REQUIRED' ? msg(lang, 'high_value', { amt: inr(pending.payload.amount) }) : e.code === 'DUPLICATE_WARNING' ? msg(lang, 'dup_warn') : e.message;
              result = tapOnly(spoken);
            }
          }
        } else if (draft?.stage === 'NEEDS_NEW') {
          const forced = draft.entity === 'customer' ? { createCustomer: true } : { createProduct: true };
          result = await planWrite(ctx, draft.parsed, norm, lang, known, { ...planOpts, forced });
        } else result = res('info', msg(lang, 'nothing_pending'));
      } else if (control.type === 'REJECT') {
        if (pending) { await cancelPending(ctx, pending.id); result = res('cancelled', msg(lang, 'cancelled')); }
        else result = res('cancelled', msg(lang, 'cancelled'));
      } else if (control.type === 'EDIT_AMOUNT' && pending) {
        const upd = await editPending(ctx, pending.id, { amount: control.amount });
        result = awaitingResult(lang, upd);
      } else if (control.type === 'UNDO') {
        const last = await findLastUndoable(prisma, ctx.businessId);
        if (!last) result = res('info', msg(lang, 'nothing_to_undo'));
        else {
          const p = await createPending(ctx, { sessionId, interactionId, payload: { intent: 'UNDO', undo: { kind: last.kind, id: last.id, what: last.what } }, lang, idempotencyKey: input.idempotencyKey, fingerprint: crypto.createHash('sha256').update(norm.normalized).digest('hex') });
          result = awaitingResult(lang, p);
        }
      } else if (control.type === 'REPEAT') {
        const prev = await prisma.voiceInteraction.findFirst({ where: { businessId: ctx.businessId, sessionId, response: { not: null }, NOT: { intent: 'REPEAT' } }, orderBy: { createdAt: 'desc' } });
        result = res('info', prev?.response || msg(lang, 'greet'));
      } else if (control.type === 'HELP') result = res('info', msg(lang, 'help'));
      else if (control.type === 'STOP') result = res('info', msg(lang, 'stop'), { data: { stop: true } });
      else {
        // follow-up answers to a question we asked ("Kitne rupaye?" -> "paanch sau")
        let handled = false;
        if (draft && ['NEEDS_FIELD', 'NEEDS_AMOUNT_CHOICE', 'NEEDS_CHOICE'].includes(draft.stage)) {
          const fresh = ruleParse({ norm, customers: known.customers.map((c) => c.name), products: known.products });
          if (fresh.intent === 'UNKNOWN') {
            const filled = fillDraft(draft, norm, known);
            if (filled) {
              handled = true;
              const forced = filled._forced ? (filled._forced.entity === 'customer' ? { customerId: filled._forced.id } : { productId: filled._forced.id }) : {};
              if (QUERY_INTENTS.includes(filled.intent)) {
                const nm = filled._forced ? draft.candidates.find((c) => c.id === filled._forced.id).name : null;
                const q = nm ? { ...filled, ...(draft.entity === 'customer' ? { customer_name: nm } : { product_name: nm }) } : filled;
                result = await answerQuery(ctx, q, lang, known);
              } else result = await planWrite(ctx, filled, norm, lang, known, { ...planOpts, forced });
            }
          }
        }
        if (!handled) {
          if (!norm.normalized) result = res('error', msg(lang, 'not_understood'));
          else {
            const got = await getParsed(norm, text, known, lastExtracted ? { last_intent: lastExtracted.intent, last_customer: lastExtracted.customer_name, last_amount: lastExtracted.amount } : null);
            tokens = got.tokens; source = got.source;
            let parsed = applyFollowUp(got.parsed, norm, lastExtracted, known.customers);
            if (parsed.intent === 'UNKNOWN' || parsed.intent === 'CONFIRM' || parsed.intent === 'REJECT') {
              result = pending ? res('awaiting_confirmation', msg(lang, 'ask_yes_no'), { pending: pendingView(pending), intent: pending.type }) : res('error', parsed.clarification_question || msg(lang, 'not_understood'));
            } else if (parsed.confidence < 0.5 || (WRITE_INTENTS.includes(parsed.intent) && parsed.confidence < 0.6 && !parsed.missing_fields?.length)) {
              result = res('needs_info', parsed.clarification_question || msg(lang, 'not_sure'), { intent: parsed.intent });
            } else if (['UNDO', 'CANCEL', 'REPEAT', 'HELP'].includes(parsed.intent)) {
              result = res('info', msg(lang, parsed.intent === 'HELP' ? 'help' : 'not_understood'));
            } else if (WRITE_INTENTS.includes(parsed.intent) && source === 'llm' && !parsed._amountChecked) {
              const chk = crossCheckAmount(parsed.amount, norm.numberValues);
              if (!chk.ok) {
                // LLM amount disagrees with the numbers actually spoken: never guess, ask.
                const cands = norm.numberValues;
                result = cands.length
                  ? res('needs_info', msg(lang, 'amount_mismatch', { list: cands.map((c) => inr(c)).join(' / ') }), { intent: parsed.intent, draft: { stage: 'NEEDS_AMOUNT_CHOICE', parsed: { ...parsed, amount: null }, candidates: cands } })
                  : needField(lang, { ...parsed, amount: null }, ['amount']);
              }
            }
            if (!result) {
              result = QUERY_INTENTS.includes(parsed.intent) ? await answerQuery(ctx, parsed, lang, known) : await planWrite(ctx, parsed, norm, lang, known, planOpts);
              result.extracted = result.extracted || parsed;
            }
          }
        }
      }
    }
  } catch (e) {
    if (e.status && e.code) { // domain errors (e.g. expired / already executed) become spoken errors
      result = res('error', e.message, { data: { code: e.code } });
    } else throw e;
  }

  const outDraft = result.draft || null;
  const extracted = result.extracted || (result.draft?.parsed ?? null);
  await prisma.voiceInteraction.create({
    data: {
      id: interactionId, businessId: ctx.businessId, userId: ctx.userId, sessionId, transcript: text.slice(0, 500), normalized: norm.normalized.slice(0, 500),
      language: lang, intent: result.intent || extracted?.intent || null, extracted: extracted || undefined, draft: outDraft || undefined,
      response: result.message, status: result.state, latencyMs: Date.now() - started, tokens: tokens || null,
    },
  });
  logger.debug({ intent: result.intent, state: result.state, source, latencyMs: Date.now() - started, tokens }, 'voice understood');
  const { draft: _d, ...pub } = result;
  return { ...pub, sessionId, interactionId, transcript: text, normalized: norm.normalized, language: lang, source, numbers: norm.numberValues };
}

export async function voiceHistory(businessId, { sessionId, limit = 30 }) {
  return prisma.voiceInteraction.findMany({
    where: { businessId, ...(sessionId ? { sessionId } : {}) }, orderBy: { createdAt: 'desc' }, take: limit,
    select: { id: true, sessionId: true, transcript: true, intent: true, response: true, status: true, createdAt: true, language: true },
  });
}

export { executePending, cancelPending, editPending };

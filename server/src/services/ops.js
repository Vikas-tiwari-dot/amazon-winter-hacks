// Core money / stock operations. Used by REST routes (manual) AND by confirmed voice actions,
// so both paths enforce exactly the same rules. Every function runs inside a DB transaction (tx).
import { D, MAX_AMOUNT, MAX_QTY, inr, fmtQty } from '../utils/money.js';
import { badRequest, conflict, notFound } from '../middleware/errorHandler.js';
import { audit } from './audit.js';
import { getSettings } from './settings.js';
import { normalizeName } from '../ai/matching.js';

export const UNDO_WINDOW_MS = 24 * 60 * 60 * 1000;

export function checkAmount(v, label = 'Amount') {
  const a = D(v);
  if (!a.isFinite() || a.lte(0)) throw badRequest(`${label} zero ya negative nahi ho sakta.`, 'INVALID_AMOUNT');
  if (a.gt(MAX_AMOUNT)) throw badRequest(`${label} bahut bada hai (max ${inr(MAX_AMOUNT)}).`, 'AMOUNT_TOO_LARGE');
  return a.toDecimalPlaces(2);
}

export function checkQty(v, label = 'Quantity') {
  const q = D(v);
  if (!q.isFinite() || q.lte(0)) throw badRequest(`${label} zero ya negative nahi ho sakti.`, 'INVALID_QUANTITY');
  if (q.gt(MAX_QTY)) throw badRequest(`${label} bahut badi hai.`, 'QUANTITY_TOO_LARGE');
  return q.toDecimalPlaces(3);
}

// Amounts above the threshold need a second confirmation: the user must type / say the amount again.
export function requireExtraConfirm(settings, amount, confirmAmount) {
  const a = D(amount);
  if (a.lte(D(settings.confirmThreshold))) return;
  if (confirmAmount === undefined || confirmAmount === null || confirmAmount === '' || !D(confirmAmount).eq(a)) {
    throw conflict(
      `${inr(a)} badi raqam hai (limit ${inr(settings.confirmThreshold)}). Amount dobara likhkar confirm karein.`,
      'EXTRA_CONFIRM_REQUIRED',
      { amount: a.toString(), threshold: String(settings.confirmThreshold) },
    );
  }
}

const dateOrNow = (d) => (d ? new Date(d) : new Date());

export async function getCustomer(tx, businessId, id, { allowArchived = false } = {}) {
  const c = await tx.customer.findFirst({ where: { id, businessId } });
  if (!c) throw notFound('Customer nahi mila.', 'CUSTOMER_NOT_FOUND');
  if (c.archived && !allowArchived) throw conflict('Ye customer archived hai.', 'CUSTOMER_ARCHIVED');
  return c;
}

export async function getProduct(tx, businessId, id, { allowArchived = false } = {}) {
  const p = await tx.product.findFirst({ where: { id, businessId } });
  if (!p) throw notFound('Product nahi mila.', 'PRODUCT_NOT_FOUND');
  if (p.archived && !allowArchived) throw conflict('Ye product archived hai.', 'PRODUCT_ARCHIVED');
  return p;
}

export async function customerBalance(tx, businessId, customerId) {
  const r = await tx.creditTransaction.aggregate({ where: { businessId, customerId }, _sum: { delta: true } });
  return D(r._sum.delta);
}

// ---------- customers & products ----------
export async function createCustomer(tx, ctx, d) {
  const name = String(d.name || '').trim();
  if (!name) throw badRequest('Customer ka naam zaroori hai.', 'NAME_REQUIRED');
  const normalizedName = normalizeName(name);
  if (!normalizedName) throw badRequest('Naam sahi nahi hai.', 'NAME_INVALID');
  const dup = await tx.customer.findFirst({ where: { businessId: ctx.businessId, normalizedName } });
  if (dup) throw conflict(`"${dup.name}" naam ka customer pehle se hai.`, 'CUSTOMER_EXISTS');
  const c = await tx.customer.create({
    data: {
      businessId: ctx.businessId, name, normalizedName, phone: d.phone || null, notes: d.notes || null,
      creditLimit: d.creditLimit != null ? D(d.creditLimit).toString() : null,
      promisedDate: d.promisedDate ? new Date(d.promisedDate) : null, isDemo: !!ctx.isDemo,
    },
  });
  await audit(tx, ctx, { entity: 'Customer', entityId: c.id, action: 'CREATE', after: c });
  return c;
}

export async function createProduct(tx, ctx, d) {
  const name = String(d.name || '').trim();
  if (!name) throw badRequest('Product ka naam zaroori hai.', 'NAME_REQUIRED');
  const normalizedName = normalizeName(name);
  const dup = await tx.product.findFirst({ where: { businessId: ctx.businessId, normalizedName } });
  if (dup) throw conflict(`"${dup.name}" naam ka product pehle se hai.`, 'PRODUCT_EXISTS');
  const qty = D(d.quantity ?? 0);
  if (qty.lt(0)) throw badRequest('Quantity negative nahi ho sakti.', 'INVALID_QUANTITY');
  const p = await tx.product.create({
    data: {
      businessId: ctx.businessId, name, normalizedName,
      aliases: [...new Set((d.aliases || []).map((a) => String(a).trim()).filter(Boolean))],
      quantity: '0', unit: d.unit || 'piece',
      purchasePrice: d.purchasePrice != null ? D(d.purchasePrice).toString() : null,
      sellingPrice: d.sellingPrice != null ? D(d.sellingPrice).toString() : null,
      lowStockThreshold: D(d.lowStockThreshold ?? 0).toString(),
      category: d.category || null, barcode: d.barcode || null, isDemo: !!ctx.isDemo,
    },
  });
  await audit(tx, ctx, { entity: 'Product', entityId: p.id, action: 'CREATE', after: p });
  if (qty.gt(0)) {
    await applyStock(tx, ctx, p.id, { type: 'IN', delta: qty, reason: 'opening', date: d.date });
  }
  return tx.product.findFirst({ where: { id: p.id } });
}

// ---------- stock ----------
// delta is SIGNED. Atomic increment; throws (rolling the whole transaction back) if stock would go negative.
export async function applyStock(tx, ctx, productId, { type, delta, reason, note, date, saleId, reversalOfId, allowNegative = false }) {
  const d = D(delta);
  const owned = await tx.product.findFirst({ where: { id: productId, businessId: ctx.businessId }, select: { id: true } });
  if (!owned) throw notFound('Product nahi mila.', 'PRODUCT_NOT_FOUND');
  const updated = await tx.product.update({ where: { id: productId }, data: { quantity: { increment: d.toString() } } });
  const after = D(updated.quantity);
  if (updated.businessId !== ctx.businessId) throw notFound('Product nahi mila.', 'PRODUCT_NOT_FOUND');
  if (after.lt(0) && !allowNegative) {
    throw conflict(
      `${updated.name} ka stock kam hai (abhi ${fmtQty(after.minus(d))} ${updated.unit}). Pehle stock add karein ya adjustment confirm karein.`,
      'INSUFFICIENT_STOCK',
      { available: after.minus(d).toString() },
    );
  }
  const mv = await tx.stockMovement.create({
    data: {
      businessId: ctx.businessId, productId, type, quantity: d.toString(), balanceAfter: after.toString(), reason,
      note: note || null, date: dateOrNow(date), source: ctx.source || 'MANUAL', saleId: saleId || null,
      isDemo: !!ctx.isDemo, reversalOfId: reversalOfId || null,
    },
  });
  return { movement: mv, product: updated, after };
}

// type: IN | OUT | ADJUST (ADJUST sets the quantity to newQuantity)
export async function moveStock(tx, ctx, d) {
  const p = await getProduct(tx, ctx.businessId, d.productId);
  let delta;
  if (d.type === 'IN') delta = checkQty(d.quantity);
  else if (d.type === 'OUT') delta = checkQty(d.quantity).neg();
  else if (d.type === 'ADJUST') {
    const target = D(d.newQuantity);
    if (!target.isFinite() || target.lt(0)) throw badRequest('Naya stock negative nahi ho sakta.', 'INVALID_QUANTITY');
    if (target.gt(MAX_QTY)) throw badRequest('Quantity bahut badi hai.', 'QUANTITY_TOO_LARGE');
    delta = target.minus(D(p.quantity));
  } else throw badRequest('Movement type galat hai.', 'INVALID_TYPE');
  const r = await applyStock(tx, ctx, p.id, {
    type: d.type, delta, reason: d.reason || (d.type === 'IN' ? 'purchase' : d.type === 'OUT' ? 'sale' : 'correction'),
    note: d.note, date: d.date, allowNegative: !!d.allowNegative,
  });
  await audit(tx, ctx, {
    entity: 'StockMovement', entityId: r.movement.id, action: 'CREATE',
    before: { quantity: p.quantity }, after: { quantity: r.product.quantity, movement: r.movement },
  });
  return r;
}

// ---------- sales ----------
export async function createSale(tx, ctx, d) {
  const amount = checkAmount(d.amount, 'Sale amount');
  const paymentMode = d.paymentMode || 'CASH';
  let product = null;
  let qty = null;
  if (d.productId) product = await getProduct(tx, ctx.businessId, d.productId);
  if (d.quantity != null && d.quantity !== '') qty = checkQty(d.quantity);
  if (paymentMode === 'UDHAAR' && !d.customerId) throw badRequest('Udhaar sale ke liye customer chuniye.', 'CUSTOMER_REQUIRED');
  const customer = d.customerId ? await getCustomer(tx, ctx.businessId, d.customerId) : null;
  const warnings = [];
  if (paymentMode === 'UDHAAR' && customer) await enforceCreditLimitMode(tx, ctx, customer, (await customerBalance(tx, ctx.businessId, customer.id)).plus(amount));

  const sale = await tx.sale.create({
    data: {
      businessId: ctx.businessId, amount: amount.toString(), productId: product?.id ?? null,
      productName: product?.name ?? d.productName ?? null, quantity: qty ? qty.toString() : null,
      unit: d.unit || product?.unit || null, paymentMode, customerId: customer?.id ?? null, note: d.note || null,
      date: dateOrNow(d.date), source: ctx.source || 'MANUAL', isDemo: !!ctx.isDemo,
    },
  });

  if (product && qty) {
    await applyStock(tx, ctx, product.id, {
      type: 'OUT', delta: qty.neg(), reason: 'sale', date: sale.date, saleId: sale.id, allowNegative: !!d.allowNegative,
    });
  }
  if (paymentMode === 'UDHAAR') {
    const before = await customerBalance(tx, ctx.businessId, customer.id);
    await tx.creditTransaction.create({
      data: {
        businessId: ctx.businessId, customerId: customer.id, kind: 'CREDIT', amount: amount.toString(),
        delta: amount.toString(), note: 'Sale on credit', date: sale.date, source: ctx.source || 'MANUAL',
        saleId: sale.id, isDemo: !!ctx.isDemo,
      },
    });
    if (customer.creditLimit && before.plus(amount).gt(D(customer.creditLimit))) {
      warnings.push(`${customer.name} ki credit limit ${inr(customer.creditLimit)} cross ho gayi.`);
    }
  }
  await audit(tx, ctx, { entity: 'Sale', entityId: sale.id, action: 'CREATE', after: sale });
  return { sale, warnings };
}

// ---------- expenses ----------
export async function addExpense(tx, ctx, d) {
  const amount = checkAmount(d.amount, 'Expense amount');
  const category = String(d.category || 'Other').trim().slice(0, 60) || 'Other';
  const e = await tx.expense.create({
    data: {
      businessId: ctx.businessId, amount: amount.toString(), category, description: d.description || null,
      paymentMode: d.paymentMode === 'UPI' ? 'UPI' : 'CASH', date: dateOrNow(d.date),
      source: ctx.source || 'MANUAL', isDemo: !!ctx.isDemo,
    },
  });
  await audit(tx, ctx, { entity: 'Expense', entityId: e.id, action: 'CREATE', after: e });
  return { expense: e, warnings: [] };
}

// ---------- udhaar ----------
// creditLimitMode WARN (default) only warns after the fact; BLOCK refuses a credit that would exceed the customer's limit.
async function enforceCreditLimitMode(tx, ctx, customer, after) {
  if (!customer.creditLimit) return;
  const { creditLimitMode } = await getSettings(ctx.businessId, tx);
  if (creditLimitMode === 'BLOCK' && after.gt(D(customer.creditLimit))) {
    throw conflict(`${customer.name} ki credit limit ${inr(customer.creditLimit)} hai; ye udhaar usse zyada ho jayega, isliye nahi hua.`, 'CREDIT_LIMIT_EXCEEDED', { limit: String(customer.creditLimit), wouldBe: after.toString() });
  }
}

export async function addCredit(tx, ctx, d) {
  const amount = checkAmount(d.amount, 'Udhaar amount');
  const customer = await getCustomer(tx, ctx.businessId, d.customerId);
  const before = await customerBalance(tx, ctx.businessId, customer.id);
  await enforceCreditLimitMode(tx, ctx, customer, before.plus(amount));
  const ct = await tx.creditTransaction.create({
    data: {
      businessId: ctx.businessId, customerId: customer.id, kind: 'CREDIT', amount: amount.toString(),
      delta: amount.toString(), note: d.note || null, date: dateOrNow(d.date), source: ctx.source || 'MANUAL',
      isDemo: !!ctx.isDemo,
    },
  });
  const warnings = [];
  const after = before.plus(amount);
  if (customer.creditLimit && after.gt(D(customer.creditLimit))) {
    warnings.push(`${customer.name} ki credit limit ${inr(customer.creditLimit)} cross ho gayi (ab ${inr(after)}).`);
  }
  await audit(tx, ctx, { entity: 'CreditTransaction', entityId: ct.id, action: 'CREATE', before: { outstanding: before }, after: { ...ct, outstanding: after } });
  return { credit: ct, customer, outstanding: after, warnings };
}

export async function addRepayment(tx, ctx, d) {
  const amount = checkAmount(d.amount, 'Repayment amount');
  const customer = await getCustomer(tx, ctx.businessId, d.customerId);
  const before = await customerBalance(tx, ctx.businessId, customer.id);
  if (amount.gt(before)) {
    throw conflict(
      `${customer.name} ka sirf ${inr(before)} udhaar baaki hai. ${inr(amount)} ka repayment zyada hai. Amount sahi karein.`,
      'REPAYMENT_EXCEEDS_OUTSTANDING',
      { outstanding: before.toString() },
    );
  }
  const ct = await tx.creditTransaction.create({
    data: {
      businessId: ctx.businessId, customerId: customer.id, kind: 'REPAYMENT', amount: amount.toString(),
      delta: amount.neg().toString(), note: d.note || null, date: dateOrNow(d.date), source: ctx.source || 'MANUAL',
      isDemo: !!ctx.isDemo,
    },
  });
  const after = before.minus(amount);
  await audit(tx, ctx, { entity: 'CreditTransaction', entityId: ct.id, action: 'CREATE', before: { outstanding: before }, after: { ...ct, outstanding: after } });
  return { credit: ct, customer, outstanding: after, warnings: [] };
}

// ---------- undo (compensating entries; nothing is deleted) ----------
function assertUndoable(row, label) {
  if (!row) throw notFound(`${label} nahi mila.`, 'NOT_FOUND');
  if (row.reversedAt || row.reversalOfId) throw conflict('Ye record pehle hi undo ho chuka hai (ya reversal entry hai).', 'ALREADY_REVERSED');
  if (Date.now() - new Date(row.createdAt).getTime() > UNDO_WINDOW_MS) {
    throw conflict('Undo ka time (24 ghante) nikal gaya hai.', 'UNDO_WINDOW_PASSED');
  }
}

async function reverseMovement(tx, ctx, mv) {
  const claim = await tx.stockMovement.updateMany({ where: { id: mv.id, businessId: ctx.businessId, reversedAt: null }, data: { reversedAt: new Date() } });
  if (claim.count !== 1) throw conflict('Stock movement pehle hi undo ho chuka hai.', 'ALREADY_REVERSED');
  const type = mv.type === 'IN' ? 'OUT' : mv.type === 'OUT' ? 'IN' : 'ADJUST';
  return applyStock(tx, ctx, mv.productId, { type, delta: D(mv.quantity).neg(), reason: 'undo', note: `Undo of movement ${mv.id.slice(0, 8)}`, reversalOfId: mv.id });
}

async function reverseCredit(tx, ctx, ct) {
  const claim = await tx.creditTransaction.updateMany({ where: { id: ct.id, businessId: ctx.businessId, reversedAt: null }, data: { reversedAt: new Date() } });
  if (claim.count !== 1) throw conflict('Ye entry pehle hi undo ho chuki hai.', 'ALREADY_REVERSED');
  const rev = await tx.creditTransaction.create({
    data: {
      businessId: ctx.businessId, customerId: ct.customerId, kind: 'REVERSAL', amount: ct.amount,
      delta: D(ct.delta).neg().toString(), note: `Undo of ${ct.kind.toLowerCase()} ${ct.id.slice(0, 8)}`,
      date: new Date(), source: ctx.source || 'MANUAL', saleId: ct.saleId, isDemo: ct.isDemo, reversalOfId: ct.id,
    },
  });
  const bal = await customerBalance(tx, ctx.businessId, ct.customerId);
  if (bal.lt(0)) throw conflict('Is undo se customer ka balance negative ho jayega. Pehle baad ki repayment undo karein.', 'UNDO_NEGATIVE_BALANCE');
  return rev;
}

// kind: sale | expense | credit | stock
export async function undoTransaction(tx, ctx, kind, id) {
  const now = new Date();
  if (kind === 'sale') {
    const s = await tx.sale.findFirst({ where: { id, businessId: ctx.businessId } });
    assertUndoable(s, 'Sale');
    const claim = await tx.sale.updateMany({ where: { id, businessId: ctx.businessId, reversedAt: null }, data: { reversedAt: now } });
    if (claim.count !== 1) throw conflict('Sale pehle hi undo ho chuki hai.', 'ALREADY_REVERSED');
    const rev = await tx.sale.create({
      data: {
        businessId: ctx.businessId, amount: D(s.amount).neg().toString(), productId: s.productId, productName: s.productName,
        quantity: s.quantity, unit: s.unit, paymentMode: s.paymentMode, customerId: s.customerId,
        note: `Undo of sale ${s.id.slice(0, 8)}`, date: now, source: ctx.source || 'MANUAL', isDemo: s.isDemo, reversalOfId: s.id,
      },
    });
    const mvs = await tx.stockMovement.findMany({ where: { businessId: ctx.businessId, saleId: id, reversedAt: null, reversalOfId: null } });
    for (const mv of mvs) await reverseMovement(tx, ctx, mv);
    const cts = await tx.creditTransaction.findMany({ where: { businessId: ctx.businessId, saleId: id, reversedAt: null, kind: { not: 'REVERSAL' } } });
    for (const ct of cts) await reverseCredit(tx, ctx, ct);
    await audit(tx, ctx, { entity: 'Sale', entityId: id, action: 'UNDO', before: s, after: { reversalId: rev.id } });
    return { kind, id, reversalId: rev.id };
  }
  if (kind === 'expense') {
    const e = await tx.expense.findFirst({ where: { id, businessId: ctx.businessId } });
    assertUndoable(e, 'Expense');
    const claim = await tx.expense.updateMany({ where: { id, businessId: ctx.businessId, reversedAt: null }, data: { reversedAt: now } });
    if (claim.count !== 1) throw conflict('Expense pehle hi undo ho chuka hai.', 'ALREADY_REVERSED');
    const rev = await tx.expense.create({
      data: {
        businessId: ctx.businessId, amount: D(e.amount).neg().toString(), category: e.category,
        description: `Undo of expense ${e.id.slice(0, 8)}`, paymentMode: e.paymentMode, date: now,
        source: ctx.source || 'MANUAL', isDemo: e.isDemo, reversalOfId: e.id,
      },
    });
    await audit(tx, ctx, { entity: 'Expense', entityId: id, action: 'UNDO', before: e, after: { reversalId: rev.id } });
    return { kind, id, reversalId: rev.id };
  }
  if (kind === 'credit') {
    const ct = await tx.creditTransaction.findFirst({ where: { id, businessId: ctx.businessId } });
    assertUndoable(ct, 'Entry');
    if (ct.kind === 'REVERSAL') throw conflict('Reversal entry ko undo nahi kar sakte.', 'ALREADY_REVERSED');
    if (ct.saleId) throw conflict('Ye entry ek sale se juda hai. Sale ko undo karein.', 'LINKED_TO_SALE');
    const rev = await reverseCredit(tx, ctx, ct);
    await audit(tx, ctx, { entity: 'CreditTransaction', entityId: id, action: 'UNDO', before: ct, after: { reversalId: rev.id } });
    return { kind, id, reversalId: rev.id, customerId: ct.customerId };
  }
  if (kind === 'stock') {
    const mv = await tx.stockMovement.findFirst({ where: { id, businessId: ctx.businessId } });
    assertUndoable(mv, 'Stock movement');
    if (mv.saleId) throw conflict('Ye stock movement ek sale se juda hai. Sale ko undo karein.', 'LINKED_TO_SALE');
    const r = await reverseMovement(tx, ctx, mv);
    await audit(tx, ctx, { entity: 'StockMovement', entityId: id, action: 'UNDO', before: mv, after: { reversalId: r.movement.id } });
    return { kind, id, reversalId: r.movement.id };
  }
  throw badRequest('Undo type galat hai.', 'INVALID_KIND');
}

// Most recent record that can still be undone (used by the voice "undo" command).
export async function findLastUndoable(tx, businessId) {
  const since = new Date(Date.now() - UNDO_WINDOW_MS);
  const base = { businessId, reversedAt: null, reversalOfId: null, createdAt: { gte: since } };
  const [s, e, c, m] = await Promise.all([
    tx.sale.findFirst({ where: { ...base, amount: { gt: 0 } }, orderBy: { createdAt: 'desc' } }),
    tx.expense.findFirst({ where: { ...base, amount: { gt: 0 } }, orderBy: { createdAt: 'desc' } }),
    tx.creditTransaction.findFirst({ where: { ...base, kind: { not: 'REVERSAL' }, saleId: null }, orderBy: { createdAt: 'desc' }, include: { customer: true } }),
    tx.stockMovement.findFirst({ where: { ...base, saleId: null }, orderBy: { createdAt: 'desc' }, include: { product: true } }),
  ]);
  const cands = [];
  if (s) cands.push({ kind: 'sale', id: s.id, at: s.createdAt, what: `Sale ${inr(s.amount)}` });
  if (e) cands.push({ kind: 'expense', id: e.id, at: e.createdAt, what: `Kharcha ${inr(e.amount)} (${e.category})` });
  if (c) cands.push({ kind: 'credit', id: c.id, at: c.createdAt, what: c.kind === 'CREDIT' ? `${c.customer.name} ko ${inr(c.amount)} udhaar` : `${c.customer.name} se ${inr(c.amount)} wapas` });
  if (m) cands.push({ kind: 'stock', id: m.id, at: m.createdAt, what: `${m.product.name} stock ${D(m.quantity).gte(0) ? '+' : ''}${fmtQty(m.quantity)}` });
  cands.sort((a, b) => new Date(b.at) - new Date(a.at));
  return cands[0] || null;
}

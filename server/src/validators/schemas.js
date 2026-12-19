import { z } from 'zod';

const money = z.coerce.number().positive().max(10_000_000);
const optMoney = z.coerce.number().min(0).max(10_000_000).nullable().optional();
const qty = z.coerce.number().positive().max(100_000);
const id = z.string().uuid();
const entryDate = z.coerce.date().refine((d) => d.getTime() < Date.now() + 86_400_000, 'Future date allowed nahi hai').optional();
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// Indian mobile: optional +91 / 91 / 0, then 10 digits starting 6-9. Stored as +91XXXXXXXXXX.
export const phone = z.string().trim().transform((s) => s.replace(/[\s-]/g, '')).refine((s) => /^(\+91|91|0)?[6-9]\d{9}$/.test(s), 'Valid Indian mobile number likhein')
  .transform((s) => `+91${s.slice(-10)}`);

export const paging = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50) });

export const auth = {
  register: z.object({
    email: z.string().trim().email().max(120), password: z.string().min(8, 'Password kam se kam 8 characters ka ho').max(100),
    name: z.string().trim().min(1).max(80), shopName: z.string().trim().min(1).max(100), phone: phone.optional(),
  }),
  login: z.object({ email: z.string().trim().email(), password: z.string().min(1).max(100) }),
  refresh: z.object({ refreshToken: z.string().min(10).max(200) }),
  logout: z.object({ refreshToken: z.string().max(200).optional() }),
  forgot: z.object({ email: z.string().trim().email() }),
  reset: z.object({ token: z.string().min(10).max(200), password: z.string().min(8).max(100) }),
  change: z.object({ currentPassword: z.string().min(1).max(100), newPassword: z.string().min(8).max(100) }),
  deleteAccount: z.object({ password: z.string().min(1).max(100), confirmText: z.literal('DELETE') }),
  cancelDeletion: z.object({ password: z.string().min(1).max(100) }),
};

export const business = z.object({
  name: z.string().trim().min(1).max(100), ownerName: z.string().trim().max(80).nullable(), phone: phone.nullable(),
  shopType: z.string().trim().max(60).nullable(), address: z.string().trim().max(300).nullable(),
  gstin: z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/, 'GSTIN format galat hai').nullable().or(z.literal('').transform(() => null)),
  language: z.enum(['hi', 'hinglish', 'en']), onboardingDone: z.boolean(),
}).partial().strict();

export const customer = {
  create: z.object({
    name: z.string().trim().min(1).max(80), phone: phone.optional().or(z.literal('').transform(() => undefined)), notes: z.string().max(300).optional(),
    creditLimit: optMoney, promisedDate: z.coerce.date().nullable().optional(),
  }),
  update: z.object({
    name: z.string().trim().min(1).max(80), phone: phone.nullable().or(z.literal('').transform(() => null)), notes: z.string().max(300).nullable(),
    creditLimit: optMoney, promisedDate: z.coerce.date().nullable(), archived: z.boolean(),
  }).partial().strict(),
  list: paging.extend({ search: z.string().max(80).optional(), sort: z.enum(['name', 'outstanding', 'recent']).default('name'), filter: z.enum(['pending', 'overdue']).optional(), archived: z.enum(['true', 'false']).default('false').transform((v) => v === 'true') }),
  ledger: z.object({ format: z.enum(['json', 'csv', 'pdf', 'text']).default('json') }),
  reminder: z.object({ lang: z.enum(['hi', 'hinglish', 'en']).optional() }),
};

const paymentMode = z.enum(['CASH', 'UPI', 'UDHAAR']);
const confirmAmount = z.union([z.string().max(30), z.number()]).optional();
const stepUpPassword = z.string().min(1).max(200).optional();
const payloadHash = z.string().regex(/^[a-f0-9]{64}$/).optional();

export const sale = {
  create: z.object({
    amount: money, productId: id.optional(), productName: z.string().max(100).optional(), quantity: qty.optional(), unit: z.string().max(20).optional(),
    paymentMode: paymentMode.default('CASH'), customerId: id.optional(), note: z.string().max(300).optional(), date: entryDate,
    confirmAmount, stepUpPassword, allowNegative: z.boolean().optional(),
  }),
  list: paging.extend({ from: z.coerce.date().optional(), to: z.coerce.date().optional(), productId: id.optional(), paymentMode: paymentMode.optional(), search: z.string().max(80).optional() }),
};

export const expense = {
  create: z.object({ amount: money, category: z.string().trim().min(1).max(60).default('Other'), description: z.string().max(300).optional(), paymentMode: z.enum(['CASH', 'UPI']).default('CASH'), date: entryDate, confirmAmount, stepUpPassword }),
  list: paging.extend({ from: z.coerce.date().optional(), to: z.coerce.date().optional(), category: z.string().max(60).optional(), search: z.string().max(80).optional() }),
  category: z.object({ name: z.string().trim().min(1).max(60) }),
};

export const credit = {
  create: z.object({ customerId: id, amount: money, note: z.string().max(300).optional(), date: entryDate, confirmAmount, stepUpPassword }),
  list: paging.extend({ from: z.coerce.date().optional(), to: z.coerce.date().optional(), customerId: id.optional(), kind: z.enum(['CREDIT', 'REPAYMENT', 'REVERSAL']).optional() }),
};

export const product = {
  create: z.object({
    name: z.string().trim().min(1).max(80), aliases: z.array(z.string().trim().min(1).max(60)).max(20).default([]), quantity: z.coerce.number().min(0).max(100_000).default(0),
    unit: z.string().trim().min(1).max(20).default('piece'), purchasePrice: optMoney, sellingPrice: optMoney, lowStockThreshold: z.coerce.number().min(0).max(100_000).default(0),
    category: z.string().max(60).nullable().optional(), barcode: z.string().max(60).nullable().optional(),
  }),
  update: z.object({
    name: z.string().trim().min(1).max(80), aliases: z.array(z.string().trim().min(1).max(60)).max(20), unit: z.string().trim().min(1).max(20), purchasePrice: optMoney, sellingPrice: optMoney,
    lowStockThreshold: z.coerce.number().min(0).max(100_000), category: z.string().max(60).nullable(), barcode: z.string().max(60).nullable(), archived: z.boolean(),
  }).partial().strict(),
  list: z.object({ search: z.string().max(80).optional(), filter: z.enum(['low']).optional(), category: z.string().max(60).optional(), sort: z.enum(['name', 'quantity', 'recent']).default('name'), archived: z.enum(['true', 'false']).default('false').transform((v) => v === 'true') }),
  movement: z.object({
    productId: id, type: z.enum(['IN', 'OUT', 'ADJUST']), quantity: qty.optional(), newQuantity: z.coerce.number().min(0).max(100_000).optional(),
    reason: z.enum(['purchase', 'sale', 'damage', 'return', 'correction']).optional(), note: z.string().max(300).optional(), date: entryDate, allowNegative: z.boolean().optional(),
  }).refine((m) => (m.type === 'ADJUST' ? m.newQuantity !== undefined : m.quantity !== undefined), 'Quantity zaroori hai'),
};

export const undo = z.object({ kind: z.enum(['sale', 'expense', 'credit', 'stock']), confirm: z.literal(true), stepUpPassword });

export const voice = {
  understand: z.object({
    text: z.string().max(500).default(''), sessionId: z.string().min(8).max(80).optional(), language: z.enum(['hi', 'hinglish', 'en']).optional(),
    idempotencyKey: z.string().min(8).max(80).optional(),
    asrConfidence: z.number().min(0).max(1).optional(), inputMode: z.enum(['voice', 'text']).optional(), asrSource: z.enum(['browser', 'server']).optional(), expectedPayloadHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    selection: z.object({ id: z.string().uuid().optional(), createNew: z.boolean().optional() }).optional(),
  }),
  confirm: z.object({ pendingActionId: id, confirmAmount, acknowledgeDuplicate: z.boolean().optional(), payloadHash, stepUpPassword }),
  cancel: z.object({ pendingActionId: id }),
  edit: z.object({ amount: money, quantity: qty, customerId: id, productId: id, date: z.string().max(40), category: z.string().max(60), description: z.string().max(300), paymentMode }).partial().strict(),
  history: z.object({ sessionId: z.string().max(80).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }),
};

export const reports = {
  daily: z.object({ date: ymd.optional(), lang: z.enum(['hi', 'hinglish', 'en']).optional() }),
  monthly: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional(), lang: z.enum(['hi', 'hinglish', 'en']).optional() }),
  range: z.object({ from: ymd, to: ymd, lang: z.enum(['hi', 'hinglish', 'en']).optional() }),
  export: z.object({ from: ymd.optional(), to: ymd.optional(), format: z.enum(['csv', 'pdf']).default('csv') }),
};
export const dashboard = z.object({ days: z.coerce.number().int().refine((n) => [7, 30].includes(n), 'days 7 ya 30 ho').default(7), lang: z.enum(['hi', 'hinglish', 'en']).optional() });
export const audit = paging.extend({ entity: z.string().max(40).optional() });

export const members = {
  create: z.object({
    email: z.string().trim().email().max(120), name: z.string().trim().min(1).max(80),
    role: z.enum(['MANAGER', 'ACCOUNTANT', 'STAFF', 'VIEWER', 'OWNER']),
    password: z.string().min(8, 'Password kam se kam 8 characters ka ho').max(100),
  }),
  update: z.object({ role: z.enum(['OWNER', 'MANAGER', 'ACCOUNTANT', 'STAFF', 'VIEWER']).optional(), status: z.enum(['ACTIVE', 'SUSPENDED', 'REMOVED']).optional() })
    .refine((v) => v.role !== undefined || v.status !== undefined, 'role ya status dein'),
};
export const security = {
  killSwitch: z.object({ enabled: z.boolean() }),
  verify: z.object({ batch: z.coerce.number().int().min(100).max(5000).optional() }),
};

export const ai = {
  ask: z.object({ question: z.string().trim().min(1).max(300), language: z.enum(['hi', 'hinglish', 'en']).optional() }),
  speak: z.object({ text: z.string().trim().min(1).max(600), language: z.enum(['hi-IN', 'en-IN']).default('hi-IN') }),
  notifications: z.object({ unread: z.enum(['true', 'false']).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }),
  runChecks: z.object({ force: z.boolean().optional(), async: z.boolean().optional() }),
  transcribeQuery: z.object({ lang: z.enum(['hi-IN', 'en-IN']).optional(), rate: z.coerce.number().int().optional(), stream: z.enum(['0', '1']).optional() }),
};

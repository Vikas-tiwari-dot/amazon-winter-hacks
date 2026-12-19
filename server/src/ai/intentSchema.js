import { z } from 'zod';

export const INTENTS = [
  'ADD_SALE', 'ADD_EXPENSE', 'ADD_CREDIT', 'RECORD_REPAYMENT', 'ADD_STOCK', 'REMOVE_STOCK', 'UPDATE_STOCK',
  'GET_SALES', 'GET_EXPENSES', 'GET_PROFIT', 'GET_CUSTOMER_BALANCE', 'GET_ALL_DUES', 'GET_LOW_STOCK',
  'GET_INVENTORY', 'GET_BUSINESS_SUMMARY', 'GET_REPAYMENTS', 'SEND_REMINDER', 'UNKNOWN',
  // control intents (normally detected deterministically, but accepted from the LLM too)
  'CONFIRM', 'REJECT', 'UNDO', 'CANCEL', 'REPEAT', 'HELP',
];

export const WRITE_INTENTS = ['ADD_SALE', 'ADD_EXPENSE', 'ADD_CREDIT', 'RECORD_REPAYMENT', 'ADD_STOCK', 'REMOVE_STOCK', 'UPDATE_STOCK'];

export const DATE_RANGES = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month'];

const nullableStr = z.string().max(200).nullable().optional();

// Strict: unknown keys or wrong types are rejected (malformed / malicious LLM output).
export const intentSchema = z
  .object({
    intent: z.enum(INTENTS),
    customer_name: nullableStr,
    amount: z.number().finite().nonnegative().nullable().optional(),
    product_name: nullableStr,
    quantity: z.number().finite().nonnegative().nullable().optional(),
    unit: nullableStr,
    category: nullableStr,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    date_range: z.enum(DATE_RANGES).nullable().optional(),
    description: nullableStr,
    confidence: z.number().min(0).max(1),
    missing_fields: z.array(z.string().max(40)).max(10).default([]),
    clarification_question: z.string().max(300).nullable().optional(),
    language: z.enum(['hi', 'hinglish', 'en']).default('hinglish'),
  })
  .strict();

export function parseIntentJson(raw) {
  let obj;
  try {
    obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return { ok: false, error: 'Output is not valid JSON' };
  }
  const r = intentSchema.safeParse(obj);
  return r.success
    ? { ok: true, data: r.data }
    : { ok: false, error: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
}

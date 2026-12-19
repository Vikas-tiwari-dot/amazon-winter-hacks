// Contract between Express and the (future, separate) Python AI service. Express is the ONLY caller; the service holds no
// database credentials and has no write endpoint. Whatever it returns is untrusted: it is schema-validated, bounded,
// checked against what the user actually said and the actor's role, resolved against the tenant's own data BY EXPRESS, and
// can only ever become a PendingAction that still needs the user's hash-bound confirmation.
import { z } from 'zod';
import { fixedDecimal } from '../gateway/intent.js';

export const CONTRACT_VERSION = '1';
export const AGENT_OPERATIONS = ['ADD_SALE', 'ADD_EXPENSE', 'ADD_CREDIT', 'RECORD_REPAYMENT', 'ADD_STOCK', 'REMOVE_STOCK', 'UPDATE_STOCK']; // never UNDO
export const MAX_AGENT_AMOUNT = 10_000_000;

const decimal = z.string().regex(/^\d{1,9}(\.\d{1,3})?$/);
const text = (n) => z.string().max(n).refine((s) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s), 'control characters');
const ref = z.union([z.object({ id: z.string().min(1).max(64) }).strict(), z.object({ name: text(80).transform((s) => s.trim()).pipe(z.string().min(1)) }).strict()]);

const proposal = z.object({
  operation: z.enum(AGENT_OPERATIONS),
  params: z.object({
    amount: decimal.optional(), quantity: decimal.optional(), customerRef: ref.optional(), productRef: ref.optional(),
    unit: text(20).optional(), paymentMode: z.enum(['CASH', 'UPI', 'CARD', 'UDHAAR', 'OTHER']).optional(), category: text(60).optional(),
    note: text(200).optional(), date: z.string().datetime().optional(),
  }).strict(),
  confidence: z.number().min(0).max(1), rationale: text(300), sourceSpan: text(200).optional(),
}).strict();

const evidence = z.object({ id: z.string().max(40), tool: z.string().max(60), args: z.record(z.string(), z.unknown()).optional(), asOf: z.string().max(40), source: z.literal('postgres'), rowCount: z.number().int().min(0), resultHash: z.string().max(80) }).strict();
const common = { requestId: z.string().min(8).max(80), agent: z.object({ name: z.string().max(40), version: z.string().max(40), model: z.string().max(80), promptVersion: z.string().max(40) }).strict(), evidence: z.array(evidence).max(20).default([]), usage: z.object({ inputTokens: z.number().int().min(0), outputTokens: z.number().int().min(0), latencyMs: z.number().min(0) }).strict().optional() };

export const agentResponseSchema = z.discriminatedUnion('outcome', [
  z.object({ ...common, outcome: z.literal('PROPOSAL'), proposal }).strict(),
  z.object({ ...common, outcome: z.literal('CLARIFICATION'), clarification: z.object({ question: text(300), options: z.array(z.object({ id: z.string().max(40), label: text(80) }).strict()).max(6).optional() }).strict() }).strict(),
  z.object({ ...common, outcome: z.literal('ANSWER'), answer: z.object({ text: text(1500), claims: z.array(z.object({ text: text(300), evidenceId: z.string().max(40) }).strict()).max(20) }).strict() }).strict(),
  z.object({ ...common, outcome: z.literal('REFUSAL'), reason: text(300) }).strict(),
]);

export class AgentContractError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// PII minimisation (D9): Express matches names itself and sends at most `limit` candidates that the utterance actually
// mentions. The full customer/product list is never sent.
export function candidatesFor(utterance, entities, limit = 5) {
  const words = new Set(String(utterance).toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3));
  const hits = entities.filter((e) => String(e.name).toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).some((p) => p.length >= 3 && words.has(p)));
  return hits.slice(0, limit).map((e) => ({ id: e.id, name: e.name }));
}

export function buildInterpretRequest({ requestId, actor, locale, language, text: utterance, asrConfidence, recentTurns = [], capabilities, customers = [], products = [] }) {
  return {
    requestId, actor: { userId: actor.userId, role: actor.role }, locale, language, currency: 'INR',
    utterance: { text: String(utterance).slice(0, 500), asr: { confidence: typeof asrConfidence === 'number' ? asrConfidence : null } },
    conversation: { recentTurns: recentTurns.slice(-5).map((t) => ({ role: t.role, text: String(t.text).slice(0, 300) })) },
    known: { customers: candidatesFor(utterance, customers), products: candidatesFor(utterance, products) },
    capabilities: capabilities.filter((c) => AGENT_OPERATIONS.includes(c)),
  };
}

// Returns a safe, normalised proposal or throws. `spokenNumbers` = numbers Express itself parsed from the utterance:
// the agent may not invent an amount the user never said (same cross-check the Groq path already uses).
export function validateAgentResponse(raw, { capabilities, spokenNumbers = [], requestId }) {
  const parsed = agentResponseSchema.safeParse(raw);
  if (!parsed.success) throw new AgentContractError('SCHEMA_VIOLATION', 'agent response did not match the contract');
  const r = parsed.data;
  if (requestId && r.requestId !== requestId) throw new AgentContractError('REQUEST_MISMATCH', 'agent response is for a different request');
  if (r.outcome !== 'PROPOSAL') return r;
  const { operation, params } = r.proposal;
  if (!capabilities.includes(operation)) throw new AgentContractError('CAPABILITY_DENIED', `operation ${operation} is not allowed for this user`);
  const spoken = new Set(spokenNumbers.map((n) => fixedDecimal(String(n), 3)));
  for (const k of ['amount', 'quantity']) {
    if (params[k] === undefined) continue;
    if (Number(params[k]) <= 0 || Number(params[k]) > MAX_AGENT_AMOUNT) throw new AgentContractError('OUT_OF_BOUNDS', `${k} out of bounds`);
    if (!spoken.has(fixedDecimal(params[k], 3))) throw new AgentContractError('UNSPOKEN_NUMBER', `${k} was not stated by the user`);
  }
  if (['ADD_SALE', 'ADD_EXPENSE', 'ADD_CREDIT', 'RECORD_REPAYMENT'].includes(operation) && params.amount === undefined) throw new AgentContractError('MISSING_AMOUNT', 'amount is required');
  return r;
}

// Narrative answers may only quote numbers present in the evidence the agent cites (best effort; otherwise show raw evidence).
export function answerIsGrounded(answer, evidenceOutputs) {
  const known = new Set(evidenceOutputs.flatMap((o) => String(o).match(/\d+(?:\.\d+)?/g) || []));
  return (answer.text.match(/\d+(?:\.\d+)?/g) || []).every((n) => known.has(n));
}

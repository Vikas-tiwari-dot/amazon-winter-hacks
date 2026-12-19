// Advisor orchestrator. READ-ONLY by construction: it can call only the tools in tools.js (prisma reads), never ops/gateway.
// The model (if any) may only choose a whitelisted tool; the answer text is built from the query result; optional LLM
// narration is accepted only if every number in it appears in the evidence.
import crypto from 'node:crypto';
import { can } from '../../gateway/permissions.js';
import { chat } from '../../ai/groqClient.js';
import { getConfig, llmReady } from '../../integrations/registry.js';
import { AppError } from '../../middleware/errorHandler.js';
import { logger } from '../../utils/logger.js';
import { routeQuestion, parseLlmRoute, ROUTER_SYSTEM_PROMPT, TOOLS, renderAnswer, isGrounded, NOT_UNDERSTOOD, NOT_ALLOWED, SUGGESTIONS } from './core.js';

const lang3 = (l) => (l === 'en' || l === 'hi' ? l : 'hinglish');

export async function ask(ctx, { question, language = 'hinglish' }, deps = {}) {
  const tools = deps.tools || (await import('./tools.js')).toolImpl; // DB-bound modules load lazily (keeps this file unit-testable)
  const usage = deps.checkBudget && deps.record ? null : await import('../aiUsage.js');
  const llm = deps.llm === undefined ? (llmReady() ? (m) => chat(m, { timeoutMs: 6000 }) : null) : deps.llm;
  const lang = lang3(language);
  const q = String(question || '').trim();
  if (!q || q.length > 300) throw new AppError(400, 'BAD_QUESTION', 'Sawal 1 se 300 characters ka hona chahiye.');
  await (deps.checkBudget || usage.checkAiBudget)(ctx);
  const started = Date.now();
  let plan = routeQuestion(q); let tokens = null;
  if (!plan && llm) {
    try {
      const out = await llm([{ role: 'system', content: ROUTER_SYSTEM_PROMPT }, { role: 'user', content: JSON.stringify({ question: q }) }]);
      tokens = out.tokens ?? null; plan = parseLlmRoute(out.content); // null if invalid / hallucinated tool => treated as "not understood"
    } catch (e) { logger.warn({ kind: e.kind }, 'advisor LLM routing failed; falling back to "not understood"'); }
  }
  const provider = plan?.source === 'llm' ? getConfig().llm.provider : 'rules';
  const done = (extra) => { (deps.record || usage.recordInteraction)(ctx, { kind: 'ADVISOR', provider, question: q, tools: plan ? [plan.tool] : [], latencyMs: Date.now() - started, tokens, model: getConfig().llm.modelId || null, ...extra }); };
  if (!plan) { done({ grounded: true, ok: true }); return { answer: NOT_UNDERSTOOD[lang], evidence: [], tool: null, understood: false, grounded: true, provider, suggestions: SUGGESTIONS[lang] }; }
  const meta = TOOLS[plan.tool];
  if (!can(ctx.role, meta.permission)) { done({ ok: false, errorKind: 'forbidden', grounded: true }); return { answer: NOT_ALLOWED[lang], evidence: [], tool: plan.tool, understood: true, allowed: false, grounded: true, provider }; }
  const { data, evidence } = await tools[plan.tool](ctx, { period: plan.period, limit: plan.limit });
  let answer = renderAnswer(plan.tool, data, lang, plan.period);
  let narrated = false;
  if (llm && getConfig().llm.advisorNarration) {
    try {
      const out = await llm([{ role: 'system', content: `Rewrite the answer in one short friendly ${lang} sentence. Use ONLY facts and numbers from the data. Reply with plain text.` }, { role: 'user', content: JSON.stringify({ data, answer }) }]);
      if (out.content && isGrounded(out.content, { data, answer })) { answer = out.content.trim(); narrated = true; }
    } catch { /* keep the template answer */ }
  }
  const grounded = isGrounded(answer, data); // true only if every number in the final text appears in the query result
  done({ grounded, ok: true });
  return { answer, tool: plan.tool, understood: true, period: plan.period, evidence: [{ ...evidence, result: data }], grounded, narrated, provider, requestId: crypto.randomUUID() };
}

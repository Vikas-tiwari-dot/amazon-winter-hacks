// Cost control + audit of every external AI call (STT / TTS / advisor / intent). Question text is NOT stored unless
// AGENT_LOG_QUESTIONS=true (privacy default: only a SHA-256 hash).
import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { logger } from '../utils/logger.js';
import { AppError } from '../middleware/errorHandler.js';
import { getConfig } from '../integrations/registry.js';
import { istStartOfDay } from '../utils/time.js';

export async function checkAiBudget(ctx) {
  const limit = getConfig().aiDailyCallLimit;
  const used = await prisma.agentInteraction.count({ where: { businessId: ctx.businessId, createdAt: { gte: istStartOfDay() } } });
  if (used >= limit) throw new AppError(429, 'AI_BUDGET_EXCEEDED', 'Aaj ki AI limit poori ho gayi. Kal dobara try karein.', { used, limit });
  return { used, limit };
}

export async function recordInteraction(ctx, { kind, provider, model = null, tools = null, question = null, grounded = null, ok = true, errorKind = null, latencyMs = null, tokens = null }) {
  try {
    await prisma.agentInteraction.create({
      data: {
        businessId: ctx.businessId, userId: ctx.userId ?? null, kind, provider, model, tools: tools ?? undefined, grounded, ok, errorKind, latencyMs, tokens, // undefined (not null) for the Json column
        questionHash: question ? crypto.createHash('sha256').update(question).digest('hex') : null,
        question: question && process.env.AGENT_LOG_QUESTIONS === 'true' ? String(question).slice(0, 300) : null,
      },
    });
  } catch (err) {
    logger.error({ err: err?.code || err?.message, kind }, 'agent interaction log failed'); // never blocks the user
  }
}

import app from './app.js';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { prisma } from './config/prisma.js';
import { ensureSystemFlags } from './config/bootstrap.js';

import { assertIntegrationConfig, installLlmProvider, getConfig } from './integrations/registry.js';
import { startLocalScheduler } from './jobs/localScheduler.js';

await ensureSystemFlags();
assertIntegrationConfig(logger); // refuses to start on an invalid integration configuration
installLlmProvider();
{ const c = getConfig(); logger.info({ mode: c.mode, stt: c.stt.provider, llm: c.llm.provider, tts: c.tts.provider, queue: c.queue.provider }, 'integrations configured (MOCK providers send nothing to AWS)'); }
if (process.env.LOCAL_SCHEDULER === 'true') startLocalScheduler();

const server = app.listen(env.PORT, () => {
  logger.info(`SARATHI Voice server running on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  if (!env.groqConfigured) logger.warn('GROQ_API_KEY / GROQ_MODEL not set: voice uses the rule-based parser only');
});

function shutdown(signal) {
  logger.info(`${signal} received, shutting down`);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

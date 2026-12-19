// Adapter registry. Chooses the provider per capability from config, builds it lazily, and reports honest status.
// A provider is "VERIFIED" only after integrations/health.js performed a real successful call; mocks are always "MOCK".
import { resolveIntegrationConfig, capabilitiesOf } from './config.js';
import { createMockStt } from './stt/mock.js';
import { createTranscribeStt } from './stt/transcribe.js';
import { createBedrockLlm } from './llm/bedrock.js';
import { createMockTts } from './tts/mock.js';
import { createPollyTts } from './tts/polly.js';
import { createLocalQueue } from './queue/local.js';
import { createSqsQueue } from './queue/sqs.js';
import { setGroqClient, resetGroqClient } from '../ai/groqClient.js';
import { env } from '../config/env.js';

let cfg = null;
let adapters = {};
let verification = {};
let llmInstalled = false;

export const getConfig = () => (cfg ??= resolveIntegrationConfig(process.env));
export const getCapabilities = () => capabilitiesOf(getConfig());

export function getStt() {
  const c = getConfig();
  return (adapters.stt ??= c.stt.provider === 'transcribe' ? createTranscribeStt({ region: c.region }) : createMockStt());
}
export function getTts() {
  const c = getConfig();
  return (adapters.tts ??= c.tts.provider === 'polly' ? createPollyTts({ region: c.region, voiceId: c.tts.voiceId, engine: c.tts.engine, fallbackVoiceId: c.tts.fallbackVoiceId }) : createMockTts());
}
export function getQueue() {
  const c = getConfig();
  return (adapters.queue ??= c.queue.provider === 'sqs' ? createSqsQueue({ region: c.region, queueUrl: c.queue.queueUrl }) : createLocalQueue());
}
export function getLlm() {
  const c = getConfig();
  if (c.llm.provider === 'bedrock') return (adapters.llm ??= createBedrockLlm({ region: c.region, modelId: c.llm.modelId }));
  return (adapters.llm ??= { provider: c.llm.provider, isMock: false, modelId: c.llm.provider === 'groq' ? env.GROQ_MODEL : null });
}

// Wires Bedrock into the existing intent-extraction path (ai/llmExtract.js keeps its strict Zod validation + repair retry).
export function installLlmProvider() {
  const c = getConfig();
  if (c.llm.provider === 'bedrock') { setGroqClient(getLlm().chatImpl); llmInstalled = true; } else { resetGroqClient(); llmInstalled = false; }
}
export const llmReady = () => llmInstalled || (getConfig().llm.provider === 'groq' && env.groqConfigured);

export const recordVerification = (service, result) => { verification[service] = { ...result, at: new Date().toISOString() }; };

export function describeIntegrations() {
  const c = getConfig();
  const rows = [
    ['stt', c.stt.provider, c.stt.provider === 'mock', { languages: ['hi-IN', 'en-IN'], minConfidence: c.stt.minConfidence }],
    ['llm', c.llm.provider, c.llm.provider === 'rules', { modelId: c.llm.modelId || undefined, note: c.llm.provider === 'rules' ? 'Offline rule parser (not an LLM)' : undefined }],
    ['tts', c.tts.provider, c.tts.provider === 'mock', { voice: c.tts.voiceId, engine: c.tts.engine, fallbackVoice: c.tts.fallbackVoiceId }],
    ['queue', c.queue.provider, c.queue.provider === 'local', {}],
  ];
  return rows.map(([service, provider, mockLike, detail]) => {
    const v = verification[service];
    const status = mockLike ? 'MOCK' : v ? (v.ok ? 'VERIFIED' : 'FAILED') : 'CONFIGURED_UNVERIFIED';
    return { service, provider, status, isMock: mockLike, verification: v || null, ...detail };
  });
}

export function assertIntegrationConfig(log = console) {
  const c = getConfig();
  for (const i of c.issues) (i.level === 'error' ? log.error : log.warn)(`[integrations] ${i.code}: ${i.message}`);
  if (!c.ok) throw new Error('Invalid integration configuration; see errors above.');
  return c;
}

// test helpers
export function _reset() { cfg = null; adapters = {}; verification = {}; llmInstalled = false; resetGroqClient(); }
export function _inject(partial) { adapters = { ...adapters, ...partial }; }

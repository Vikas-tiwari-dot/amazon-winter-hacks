// Amazon Bedrock chat adapter (Converse API). Returns the same shape as the existing Groq client ({content, tokens, latencyMs})
// so ai/llmExtract.js (strict Zod validation + one repair retry) works unchanged. Model output is NEVER trusted here.
// Install for AWS mode:  npm i @aws-sdk/client-bedrock-runtime
import { LlmError } from '../../ai/groqClient.js';
import { IntegrationError, classifyAwsError } from '../errors.js';
import { withRetry } from '../retry.js';

async function defaultFactory(region) {
  let sdk;
  try { sdk = await import('@aws-sdk/client-bedrock-runtime'); } catch (e) {
    throw new IntegrationError('llm', 'sdk_missing', 'AWS mode needs the package @aws-sdk/client-bedrock-runtime (run: npm i @aws-sdk/client-bedrock-runtime).', { cause: e });
  }
  return { client: new sdk.BedrockRuntimeClient({ region }), Command: sdk.ConverseCommand };
}

// Converse needs: system separate, first message from the user, strictly alternating roles.
export function toConverse(messages) {
  const system = []; const turns = [];
  for (const m of messages) {
    if (m.role === 'system') { system.push({ text: String(m.content) }); continue; }
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.content.push({ text: String(m.content) });
    else turns.push({ role, content: [{ text: String(m.content) }] });
  }
  if (!turns.length || turns[0].role !== 'user') turns.unshift({ role: 'user', content: [{ text: '(begin)' }] });
  return { system, messages: turns };
}

export function toLlmError(e) {
  const ie = classifyAwsError('llm', e);
  const kind = { throttled: 'rate_limit', timeout: 'timeout', network: 'network', sdk_missing: 'unconfigured', unconfigured: 'unconfigured' }[ie.kind] || 'http';
  const err = new LlmError(kind, ie.message);
  err.cause = ie;
  return err;
}

export function createBedrockLlm({ region, modelId, factory = defaultFactory, maxTokens = 400, retries = 1, sleep } = {}) {
  if (!modelId) throw new IntegrationError('llm', 'unconfigured', 'BEDROCK_MODEL_ID is required');
  let ready;
  const get = () => (ready ??= factory(region));
  // drop-in for groqClient's `impl({ messages, timeoutMs })`
  async function chatImpl({ messages, timeoutMs = 8000 }) {
    const started = Date.now();
    try {
      return await withRetry(async () => {
        const { client, Command } = await get();
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const res = await client.send(new Command({ modelId, ...toConverse(messages), inferenceConfig: { maxTokens, temperature: 0 } }), { abortSignal: ctrl.signal });
          const content = (res.output?.message?.content ?? []).map((c) => c.text ?? '').join('').trim();
          return { content, tokens: res.usage?.totalTokens ?? null, latencyMs: Date.now() - started };
        } catch (e) { throw classifyAwsError('llm', e); } finally { clearTimeout(timer); }
      }, { retries, sleep });
    } catch (e) { throw toLlmError(e); }
  }
  return { provider: 'bedrock', isMock: false, modelId, chatImpl };
}

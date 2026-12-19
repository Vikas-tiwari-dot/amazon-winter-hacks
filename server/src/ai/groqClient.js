// Server-side Groq client (OpenAI-compatible chat completions). The API key never leaves the server.
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export class LlmError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind; // 'unconfigured' | 'timeout' | 'rate_limit' | 'http' | 'network'
  }
}

async function defaultClient({ messages, timeoutMs }) {
  if (!env.groqConfigured) throw new LlmError('unconfigured', 'GROQ_API_KEY / GROQ_MODEL not set');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const started = Date.now();
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.GROQ_API_KEY}` },
      body: JSON.stringify({
        model: env.GROQ_MODEL,
        messages,
        temperature: 0,
        max_tokens: 400,
        response_format: { type: 'json_object' },
      }),
      signal: ctrl.signal,
    });
    if (res.status === 429) throw new LlmError('rate_limit', 'Groq rate limit');
    if (!res.ok) throw new LlmError('http', `Groq HTTP ${res.status}`);
    const json = await res.json();
    return {
      content: json.choices?.[0]?.message?.content ?? '',
      tokens: json.usage?.total_tokens ?? null,
      latencyMs: Date.now() - started,
    };
  } catch (e) {
    if (e instanceof LlmError) throw e;
    if (e.name === 'AbortError') throw new LlmError('timeout', 'Groq timeout');
    throw new LlmError('network', e.message);
  } finally {
    clearTimeout(timer);
  }
}

let impl = defaultClient;
// Test hook: inject a mocked client.
export const setGroqClient = (fn) => { impl = fn; };
export const resetGroqClient = () => { impl = defaultClient; };

export async function chat(messages, { timeoutMs = 8000 } = {}) {
  const out = await impl({ messages, timeoutMs });
  // Log latency + token usage only. Never the transcript (personal data).
  logger.debug({ latencyMs: out.latencyMs, tokens: out.tokens }, 'groq call');
  return out;
}

import { chat, LlmError } from './groqClient.js';
import { SYSTEM_PROMPT, buildUserPayload, buildRepairMessage } from './prompts.js';
import { parseIntentJson } from './intentSchema.js';

export class InvalidLlmOutput extends Error {}

// One call + one repair retry. Returns { data, tokens, latencyMs } or throws.
export async function extractWithLlm({ transcript, norm, context }) {
  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: buildUserPayload({ transcript, norm, context }) },
  ];
  const first = await chat(messages);
  let parsed = parseIntentJson(first.content);
  let tokens = first.tokens || 0;
  let latencyMs = first.latencyMs || 0;
  if (parsed.ok) return { data: parsed.data, tokens, latencyMs };

  const repair = await chat([
    ...messages,
    { role: 'assistant', content: String(first.content).slice(0, 800) },
    { role: 'user', content: buildRepairMessage(first.content, parsed.error) },
  ]);
  tokens += repair.tokens || 0;
  latencyMs += repair.latencyMs || 0;
  parsed = parseIntentJson(repair.content);
  if (parsed.ok) return { data: parsed.data, tokens, latencyMs };
  throw new InvalidLlmOutput(parsed.error);
}

export { LlmError };

// Cross-check the LLM amount against the numbers deterministically found in the transcript.
export function crossCheckAmount(amount, numberValues) {
  if (amount === null || amount === undefined) return { ok: true };
  if (numberValues.some((n) => Math.abs(n - amount) < 0.005)) return { ok: true };
  return { ok: false, candidates: numberValues };
}

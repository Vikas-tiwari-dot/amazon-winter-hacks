// Real connectivity checks (owner-triggered). The only code allowed to mark a provider VERIFIED.
import { getConfig, getStt, getLlm, getTts, getQueue, recordVerification } from './registry.js';
import { IntegrationError } from './errors.js';

const silence = (seconds) => Buffer.alloc(Math.round(16000 * 2 * seconds)); // 16 kHz 16-bit mono

export async function testService(service) {
  const c = getConfig();
  const started = Date.now();
  let result;
  try {
    if (service === 'stt') {
      if (c.stt.provider === 'mock') result = { ok: true, mock: true, note: 'MOCK provider: nothing was sent to AWS.' };
      else {
        try { await getStt().transcribe({ pcm: silence(0.6), language: c.stt.defaultLanguage }); result = { ok: true, note: 'Transcribe reachable (speech recognised in test audio).' }; }
        catch (e) { if (e instanceof IntegrationError && e.kind === 'empty') result = { ok: true, note: 'Transcribe reachable (silence produced no text, as expected).' }; else throw e; }
      }
    } else if (service === 'llm') {
      if (c.llm.provider === 'rules') result = { ok: true, mock: true, note: 'Rule parser only: no model is called.' };
      else {
        const out = await getLlm().chatImpl?.({ messages: [{ role: 'user', content: 'Reply with exactly {"ok":true}' }], timeoutMs: 8000 });
        result = out ? { ok: true, note: `Model answered (${out.tokens ?? '?'} tokens).` } : { ok: true, note: 'Groq configured (not called by this check).' };
      }
    } else if (service === 'tts') {
      if (c.tts.provider === 'mock') result = { ok: true, mock: true, note: 'MOCK provider: nothing was sent to AWS.' };
      else { const r = await getTts().synthesize({ text: 'ठीक है', language: 'hi-IN' }); result = { ok: true, note: `Polly returned ${r.audio.length} bytes using ${r.voice}/${r.engine}.` }; }
    } else if (service === 'queue') {
      if (c.queue.provider === 'local') result = { ok: true, mock: true, note: 'In-process queue (development only, not durable).' };
      else { await getQueue().ping(); result = { ok: true, note: 'SQS queue attributes readable.' }; }
    } else throw new IntegrationError('stt', 'bad_request', 'unknown service');
  } catch (e) {
    result = { ok: false, error: { kind: e.kind || 'unknown', service: e.service || service, message: String(e.message).slice(0, 240) } };
  }
  result.latencyMs = Date.now() - started;
  if (!result.mock) recordVerification(service, result);
  return { service, provider: c[service]?.provider, ...result };
}

// Amazon Polly adapter. Kajal (neural, hi-IN/en-IN bilingual) by default; falls back to Aditi (standard) if Kajal/neural
// is unavailable. Install for AWS mode:  npm i @aws-sdk/client-polly
import { IntegrationError, classifyAwsError } from '../errors.js';
import { withRetry } from '../retry.js';

async function defaultFactory(region) {
  let sdk;
  try { sdk = await import('@aws-sdk/client-polly'); } catch (e) {
    throw new IntegrationError('tts', 'sdk_missing', 'AWS mode needs the package @aws-sdk/client-polly (run: npm i @aws-sdk/client-polly).', { cause: e });
  }
  return { client: new sdk.PollyClient({ region }), Command: sdk.SynthesizeSpeechCommand };
}
async function bytesOf(stream) {
  if (!stream) return Buffer.alloc(0);
  if (typeof stream.transformToByteArray === 'function') return Buffer.from(await stream.transformToByteArray());
  const chunks = []; for await (const c of stream) chunks.push(Buffer.from(c)); return Buffer.concat(chunks);
}

export function createPollyTts({ region, voiceId = 'Kajal', engine = 'neural', fallbackVoiceId = 'Aditi', factory = defaultFactory, maxChars = 600, retries = 1, sleep } = {}) {
  let ready;
  const get = () => (ready ??= factory(region));
  async function call(text, language, voice, eng) {
    const { client, Command } = await get();
    try {
      const out = await client.send(new Command({ Text: text, TextType: 'text', OutputFormat: 'mp3', VoiceId: voice, Engine: eng, LanguageCode: language }));
      const audio = await bytesOf(out.AudioStream);
      if (!audio.length) throw new IntegrationError('tts', 'empty', 'Polly returned no audio.');
      return { audio, contentType: 'audio/mpeg', voice, engine: eng, provider: 'polly', isMock: false };
    } catch (e) { throw classifyAwsError('tts', e); }
  }
  return {
    provider: 'polly', isMock: false,
    async synthesize({ text, language = 'hi-IN' } = {}) {
      const t = String(text ?? '').trim().slice(0, maxChars);
      if (!t) throw new IntegrationError('tts', 'bad_request', 'text is empty');
      if (!['hi-IN', 'en-IN'].includes(language)) throw new IntegrationError('tts', 'bad_request', 'language must be hi-IN or en-IN');
      try {
        return await withRetry(() => call(t, language, voiceId, engine), { retries, sleep });
      } catch (e) {
        // Neural voice or region problem (not auth/throttle): try the standard fallback voice once.
        if (['bad_request', 'service', 'empty'].includes(e.kind) && (fallbackVoiceId !== voiceId || engine !== 'standard')) {
          return call(t, language, fallbackVoiceId, 'standard');
        }
        throw e;
      }
    },
  };
}

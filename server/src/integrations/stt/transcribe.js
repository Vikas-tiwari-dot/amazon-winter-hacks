// Amazon Transcribe streaming adapter (hi-IN / en-IN). The AWS SDK is loaded lazily, so LOCAL_MOCK needs no AWS packages.
// Install for AWS mode:  npm i @aws-sdk/client-transcribe-streaming
import { IntegrationError, classifyAwsError } from '../errors.js';
import { withRetry } from '../retry.js';

const LANGS = new Set(['hi-IN', 'en-IN']);
export const BYTES_PER_SEC = 16000 * 2; // 16 kHz, 16-bit mono PCM

async function defaultFactory(region) {
  let sdk;
  try { sdk = await import('@aws-sdk/client-transcribe-streaming'); } catch (e) {
    throw new IntegrationError('stt', 'sdk_missing', 'AWS mode needs the package @aws-sdk/client-transcribe-streaming (run: npm i @aws-sdk/client-transcribe-streaming).', { cause: e });
  }
  return { client: new sdk.TranscribeStreamingClient({ region }), Command: sdk.StartStreamTranscriptionCommand };
}

export function createTranscribeStt({ region, factory = defaultFactory, retries = 1, chunkBytes = 3200, maxSeconds = 30, timeoutMs = 20_000, sleep } = {}) {
  let ready;
  const get = () => (ready ??= factory(region));

  async function once({ pcm, sampleRate, language, onPartial }) {
    const { client, Command } = await get();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    async function* audio() {
      for (let i = 0; i < pcm.length; i += chunkBytes) yield { AudioEvent: { AudioChunk: pcm.subarray(i, Math.min(i + chunkBytes, pcm.length)) } };
    }
    try {
      const out = await client.send(new Command({ LanguageCode: language, MediaEncoding: 'pcm', MediaSampleRateHertz: sampleRate, AudioStream: audio() }), { abortSignal: ctrl.signal });
      const finals = []; const confs = []; let lastPartial = '';
      for await (const ev of out.TranscriptResultStream) {
        for (const r of ev.TranscriptEvent?.Transcript?.Results ?? []) {
          const alt = r.Alternatives?.[0];
          if (!alt?.Transcript) continue;
          if (r.IsPartial) { lastPartial = alt.Transcript; onPartial?.(alt.Transcript); continue; }
          finals.push(alt.Transcript);
          for (const it of alt.Items ?? []) if (it.Type === 'pronunciation' && typeof it.Confidence === 'number') confs.push(it.Confidence);
        }
      }
      const text = (finals.join(' ') || lastPartial).trim();
      if (!text) throw new IntegrationError('stt', 'empty', 'No speech was recognised.');
      const confidence = finals.length && confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : null; // null = unknown, never "perfect"
      return { text, confidence, items: [], language, provider: 'transcribe', isMock: false, partialOnly: !finals.length };
    } catch (e) {
      throw classifyAwsError('stt', e);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    provider: 'transcribe', isMock: false,
    async transcribe({ pcm, sampleRate = 16000, language = 'hi-IN', onPartial } = {}) {
      if (!LANGS.has(language)) throw new IntegrationError('stt', 'bad_request', 'language must be hi-IN or en-IN');
      if (!Buffer.isBuffer(pcm) && !(pcm instanceof Uint8Array)) throw new IntegrationError('stt', 'bad_request', 'audio must be raw 16-bit PCM bytes');
      if (pcm.length < 3200 || pcm.length % 2 !== 0) throw new IntegrationError('stt', 'bad_request', 'audio is too short or not 16-bit aligned');
      if (pcm.length > maxSeconds * sampleRate * 2) throw new IntegrationError('stt', 'bad_request', `audio is longer than ${maxSeconds}s`);
      if (sampleRate !== 16000 && sampleRate !== 8000 && sampleRate !== 44100 && sampleRate !== 48000) throw new IntegrationError('stt', 'bad_request', 'unsupported sample rate');
      return withRetry(() => once({ pcm: Buffer.from(pcm), sampleRate, language, onPartial }), { retries, sleep });
    },
  };
}

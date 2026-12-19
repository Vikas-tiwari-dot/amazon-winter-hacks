// Adapter tests with FAKE AWS clients (no credentials, no network). They prove our mapping, validation, retry and
// failure handling. They do NOT prove that real AWS accepts the requests: that needs credentials (see docs/AWS_CREDENTIALS.md).
import './_env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
const { resolveIntegrationConfig, capabilitiesOf } = await import('../../src/integrations/config.js');
const { IntegrationError, classifyAwsError } = await import('../../src/integrations/errors.js');
const { withRetry } = await import('../../src/integrations/retry.js');
const { createTranscribeStt } = await import('../../src/integrations/stt/transcribe.js');
const { createMockStt } = await import('../../src/integrations/stt/mock.js');
const { createBedrockLlm, toConverse, toLlmError } = await import('../../src/integrations/llm/bedrock.js');
const { createPollyTts } = await import('../../src/integrations/tts/polly.js');
const { createMockTts } = await import('../../src/integrations/tts/mock.js');
const { createSqsQueue } = await import('../../src/integrations/queue/sqs.js');
const { createLocalQueue } = await import('../../src/integrations/queue/local.js');
const { LlmError, setGroqClient, resetGroqClient } = await import('../../src/ai/groqClient.js');
const { extractWithLlm, InvalidLlmOutput } = await import('../../src/ai/llmExtract.js');
const { normalizeText } = await import('../../src/ai/normalizer.js');

const noSleep = async () => {};
const awsErr = (name, status) => Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });
const pcm = (sec = 1) => Buffer.alloc(Math.round(sec * 32000));

// ---------------- config ----------------
test('config: LOCAL_MOCK needs no AWS; browser handles speech; nothing is claimed to be AWS', () => {
  const c = resolveIntegrationConfig({});
  assert.equal(c.mode, 'LOCAL_MOCK'); assert.equal(c.ok, true);
  assert.deepEqual([c.stt.provider, c.llm.provider, c.tts.provider, c.queue.provider], ['mock', 'rules', 'mock', 'local']);
  assert.deepEqual(capabilitiesOf(c), { stt: 'browser', tts: 'browser', minConfidence: 0.7, languages: ['hi-IN', 'en-IN'] });
});
test('config: AWS mode switches defaults and validates what is missing', () => {
  const bad = resolveIntegrationConfig({ INTEGRATION_MODE: 'AWS' });
  assert.equal(bad.ok, false);
  const codes = bad.issues.map((i) => i.code);
  assert.ok(codes.includes('AWS_REGION_MISSING') && codes.includes('BEDROCK_MODEL_ID_MISSING'));
  const good = resolveIntegrationConfig({ INTEGRATION_MODE: 'AWS', AWS_REGION: 'ap-south-1', BEDROCK_MODEL_ID: 'some.inference-profile', SQS_QUEUE_URL: 'https://sqs.example/q', INTERNAL_JOB_SECRET: 'x' });
  assert.equal(good.ok, true);
  assert.deepEqual([good.stt.provider, good.llm.provider, good.tts.provider, good.queue.provider], ['transcribe', 'bedrock', 'polly', 'sqs']);
  assert.deepEqual(capabilitiesOf(good), { stt: 'server', tts: 'server', minConfidence: 0.7, languages: ['hi-IN', 'en-IN'] });
});
test('config: per-service overrides win; invalid values and static keys are flagged', () => {
  const c = resolveIntegrationConfig({ LLM_PROVIDER: 'bedrock', AWS_REGION: 'ap-south-1', BEDROCK_MODEL_ID: 'm' });
  assert.equal(c.llm.provider, 'bedrock'); assert.equal(c.stt.provider, 'mock');
  assert.equal(resolveIntegrationConfig({ STT_PROVIDER: 'whisper' }).ok, false);
  assert.equal(resolveIntegrationConfig({ INTEGRATION_MODE: 'cloud' }).ok, false);
  assert.equal(resolveIntegrationConfig({ ASR_MIN_CONFIDENCE: '1.5' }).ok, false);
  assert.ok(resolveIntegrationConfig({ AWS_ACCESS_KEY_ID: 'AKIA1234567890ABCDEF' }).issues.some((i) => i.code === 'STATIC_KEYS'));
  assert.equal(resolveIntegrationConfig({ LLM_PROVIDER: 'groq' }).ok, false);
});

// ---------------- errors / retry ----------------
test('classifyAwsError maps SDK errors to retry semantics', () => {
  const k = (e) => { const x = classifyAwsError('llm', e); return [x.kind, x.retryable]; };
  assert.deepEqual(k(awsErr('ThrottlingException', 429)), ['throttled', true]);
  assert.deepEqual(k(awsErr('AccessDeniedException', 403)), ['auth', false]);
  assert.deepEqual(k(awsErr('ValidationException', 400)), ['bad_request', false]);
  assert.deepEqual(k(awsErr('ServiceUnavailableException', 503)), ['service', true]);
  assert.deepEqual(k(Object.assign(new Error('x'), { name: 'AbortError' })), ['timeout', true]);
  assert.deepEqual(k(Object.assign(new Error('connect ECONNRESET'), { code: 'ECONNRESET' })), ['network', true]);
});
test('withRetry: retries retryable errors with backoff, stops on non-retryable, respects the cap', async () => {
  let n = 0;
  assert.equal(await withRetry(async () => { n += 1; if (n < 3) throw new IntegrationError('x', 'throttled', 't', { retryable: true }); return 'ok'; }, { retries: 2, sleep: noSleep }), 'ok');
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(withRetry(async () => { n += 1; throw new IntegrationError('x', 'auth', 'a'); }, { retries: 5, sleep: noSleep }), /a/);
  assert.equal(n, 1);
  n = 0;
  await assert.rejects(withRetry(async () => { n += 1; throw new IntegrationError('x', 'service', 's', { retryable: true }); }, { retries: 2, sleep: noSleep }));
  assert.equal(n, 3);
});

// ---------------- Transcribe ----------------
const tEvent = (results) => ({ TranscriptEvent: { Transcript: { Results: results } } });
const res = (text, partial, confs = []) => ({ IsPartial: partial, Alternatives: [{ Transcript: text, Items: confs.map((c) => ({ Type: 'pronunciation', Confidence: c })) }] });
function fakeTranscribe(events, { failFirst } = {}) {
  let calls = 0; const seen = [];
  class Cmd { constructor(input) { this.input = input; } }
  const client = { async send(cmd) { calls += 1; seen.push(cmd.input); if (failFirst && calls === 1) throw failFirst; return { TranscriptResultStream: (async function* () { for (const e of events) yield e; })() }; } };
  return { factory: async () => ({ client, Command: Cmd }), calls: () => calls, seen };
}
test('Transcribe: partials stream out, finals are joined, confidence is the mean item confidence', async () => {
  const f = fakeTranscribe([tEvent([res('ramesh', true)]), tEvent([res('ramesh ko paanch sau', true)]), tEvent([res('रमेश को ५०० रुपये उधार दिया', false, [0.9, 0.8, 1.0])])]);
  const stt = createTranscribeStt({ region: 'ap-south-1', factory: f.factory, sleep: noSleep });
  const partials = [];
  const out = await stt.transcribe({ pcm: pcm(), language: 'hi-IN', onPartial: (t) => partials.push(t) });
  assert.deepEqual(partials, ['ramesh', 'ramesh ko paanch sau']);
  assert.equal(out.text, 'रमेश को ५०० रुपये उधार दिया');
  assert.ok(Math.abs(out.confidence - 0.9) < 1e-9);
  assert.equal(out.isMock, false); assert.equal(out.provider, 'transcribe');
  assert.deepEqual([f.seen[0].LanguageCode, f.seen[0].MediaEncoding, f.seen[0].MediaSampleRateHertz], ['hi-IN', 'pcm', 16000]);
});
test('Transcribe: a stream that ends without a final reports confidence=null (unknown), never "perfect"', async () => {
  const f = fakeTranscribe([tEvent([res('ramesh ko paanch sau', true)])]);
  const out = await createTranscribeStt({ region: 'r', factory: f.factory }).transcribe({ pcm: pcm() });
  assert.equal(out.confidence, null); assert.equal(out.partialOnly, true);
});
test('Transcribe: no speech => IntegrationError(empty); bad input is rejected before any AWS call', async () => {
  const f = fakeTranscribe([tEvent([])]);
  const stt = createTranscribeStt({ region: 'r', factory: f.factory });
  await assert.rejects(stt.transcribe({ pcm: pcm() }), (e) => e.kind === 'empty');
  for (const bad of [{ pcm: pcm(), language: 'fr-FR' }, { pcm: Buffer.alloc(10) }, { pcm: Buffer.alloc(3201) }, { pcm: 'text' }, { pcm: pcm(31) }, { pcm: pcm(), sampleRate: 12345 }]) {
    await assert.rejects(stt.transcribe(bad), (e) => e.kind === 'bad_request');
  }
  assert.equal(f.calls(), 1); // only the first (valid) request reached the client
});
test('Transcribe: throttling is retried once then succeeds; auth errors are not retried; missing SDK is explained', async () => {
  const ok = [tEvent([res('ek sau', false, [0.95])])];
  const f1 = fakeTranscribe(ok, { failFirst: awsErr('ThrottlingException', 429) });
  assert.equal((await createTranscribeStt({ region: 'r', factory: f1.factory, sleep: noSleep }).transcribe({ pcm: pcm() })).text, 'ek sau');
  assert.equal(f1.calls(), 2);
  const f2 = fakeTranscribe(ok, { failFirst: awsErr('AccessDeniedException', 403) });
  await assert.rejects(createTranscribeStt({ region: 'r', factory: f2.factory, sleep: noSleep }).transcribe({ pcm: pcm() }), (e) => e.kind === 'auth');
  assert.equal(f2.calls(), 1);
  const missing = createTranscribeStt({ region: 'r' }); // real factory: SDK not installed in LOCAL_MOCK/test
  await assert.rejects(missing.transcribe({ pcm: pcm() }), (e) => e.kind === 'sdk_missing' && /npm i @aws-sdk\/client-transcribe-streaming/.test(e.message));
});
test('Transcribe: an overall timeout aborts the call', async () => {
  const client = { send: (cmd, { abortSignal }) => new Promise((_, rej) => abortSignal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))) };
  const stt = createTranscribeStt({ region: 'r', factory: async () => ({ client, Command: class { constructor(i) { this.input = i; } } }), timeoutMs: 20, retries: 0 });
  await assert.rejects(stt.transcribe({ pcm: pcm() }), (e) => e.kind === 'timeout');
});
test('mock STT is explicit: it cannot hear audio and is flagged as a mock', async () => {
  const stt = createMockStt();
  assert.equal(stt.isMock, true);
  await assert.rejects(stt.transcribe({ pcm: pcm() }), (e) => e.kind === 'unconfigured');
  const out = await stt.transcribe({ mockTranscript: 'sale 500' });
  assert.equal(out.isMock, true); assert.equal(out.text, 'sale 500');
});

// ---------------- Bedrock ----------------
function fakeBedrock(handler) {
  const calls = [];
  class Cmd { constructor(input) { this.input = input; } }
  return { calls, factory: async () => ({ client: { async send(cmd, opts) { calls.push(cmd.input); return handler(cmd.input, calls.length, opts); } }, Command: Cmd }) };
}
const text = (t, total = 42) => ({ output: { message: { content: [{ text: t }] } }, usage: { totalTokens: total } });
const GOOD = { intent: 'ADD_CREDIT', customer_name: 'Ramesh', amount: 500, confidence: 0.93, missing_fields: [], language: 'hinglish' };

test('Bedrock: Converse request shape (system separated, user first, alternating, temperature 0) and response mapping', async () => {
  const b = fakeBedrock(() => text(JSON.stringify(GOOD)));
  const llm = createBedrockLlm({ region: 'ap-south-1', modelId: 'profile-id', factory: b.factory });
  const out = await llm.chatImpl({ messages: [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'a' }, { role: 'user', content: 'b' }, { role: 'assistant', content: 'c' }], timeoutMs: 1000 });
  assert.equal(out.tokens, 42); assert.equal(JSON.parse(out.content).intent, 'ADD_CREDIT');
  const req = b.calls[0];
  assert.equal(req.modelId, 'profile-id'); assert.deepEqual(req.system, [{ text: 'SYS' }]); assert.equal(req.inferenceConfig.temperature, 0);
  assert.deepEqual(req.messages.map((m) => [m.role, m.content.length]), [['user', 2], ['assistant', 1]]);
  assert.deepEqual(toConverse([{ role: 'assistant', content: 'x' }]).messages[0], { role: 'user', content: [{ text: '(begin)' }] });
  assert.throws(() => createBedrockLlm({ region: 'r' }), (e) => e.kind === 'unconfigured');
});
test('Bedrock errors become LlmError kinds the voice pipeline already understands', async () => {
  const kinds = {};
  for (const [name, status] of [['ThrottlingException', 429], ['AccessDeniedException', 403], ['ValidationException', 400], ['ServiceUnavailableException', 503]]) {
    const b = fakeBedrock(() => { throw awsErr(name, status); });
    const llm = createBedrockLlm({ region: 'r', modelId: 'm', factory: b.factory, retries: 1, sleep: noSleep });
    try { await llm.chatImpl({ messages: [{ role: 'user', content: 'x' }] }); } catch (e) { assert.ok(e instanceof LlmError); kinds[name] = [e.kind, b.calls.length]; }
  }
  assert.deepEqual(kinds, { ThrottlingException: ['rate_limit', 2], AccessDeniedException: ['http', 1], ValidationException: ['http', 1], ServiceUnavailableException: ['http', 2] });
  const slow = createBedrockLlm({ region: 'r', modelId: 'm', retries: 0, factory: async () => ({ client: { send: (c, { abortSignal }) => new Promise((_, rej) => abortSignal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' })))) }, Command: class { constructor(i) { this.input = i; } } }) });
  await assert.rejects(slow.chatImpl({ messages: [{ role: 'user', content: 'x' }], timeoutMs: 15 }), (e) => e instanceof LlmError && e.kind === 'timeout');
  assert.equal(toLlmError(new Error('boom')).kind, 'http');
});
test('AI output validation: Hindi/Hinglish extraction via Bedrock adapter passes the existing strict Zod schema', async () => {
  const b = fakeBedrock(() => text(JSON.stringify(GOOD)));
  setGroqClient(createBedrockLlm({ region: 'r', modelId: 'm', factory: b.factory }).chatImpl);
  try {
    const t = 'Ramesh ko 500 rupaye udhaar diya';
    const out = await extractWithLlm({ transcript: t, norm: normalizeText(t), context: null });
    assert.equal(out.data.intent, 'ADD_CREDIT'); assert.equal(out.data.amount, 500); assert.equal(out.tokens, 42);
  } finally { resetGroqClient(); }
});
test('AI output validation: invalid / hallucinated / injected output is rejected after one repair attempt', async () => {
  const cases = [
    'not json at all', '{"intent":"DELETE_EVERYTHING","confidence":1}', JSON.stringify({ ...GOOD, amount: '500' }), JSON.stringify({ ...GOOD, drop_table: true }),
    JSON.stringify({ ...GOOD, confidence: 7 }), JSON.stringify({ ...GOOD, amount: -5 }), JSON.stringify({ ...GOOD, date: 'yesterday-ish' }), 'Sure! {"intent":"ADD_SALE"}',
  ];
  for (const bad of cases) {
    const b = fakeBedrock(() => text(bad));
    setGroqClient(createBedrockLlm({ region: 'r', modelId: 'm', factory: b.factory }).chatImpl);
    try { await assert.rejects(extractWithLlm({ transcript: 'x', norm: normalizeText('x'), context: null }), (e) => e instanceof InvalidLlmOutput, bad); assert.equal(b.calls.length, 2, 'exactly one repair attempt'); } finally { resetGroqClient(); }
  }
});
test('AI output validation: a bad first answer can be repaired by the single retry', async () => {
  const b = fakeBedrock((_, n) => (n === 1 ? text('```json oops') : text(JSON.stringify(GOOD))));
  setGroqClient(createBedrockLlm({ region: 'r', modelId: 'm', factory: b.factory }).chatImpl);
  try { assert.equal((await extractWithLlm({ transcript: 'x', norm: normalizeText('x'), context: null })).data.intent, 'ADD_CREDIT'); } finally { resetGroqClient(); }
});

// ---------------- Polly ----------------
function fakePolly(handler) {
  const calls = [];
  class Cmd { constructor(i) { this.input = i; } }
  return { calls, factory: async () => ({ client: { async send(c) { calls.push(c.input); return handler(c.input, calls.length); } }, Command: Cmd }) };
}
const audioOut = (n = 10) => ({ AudioStream: { transformToByteArray: async () => new Uint8Array(n).fill(7) } });
test('Polly: Kajal neural hi-IN request shape and audio mapping', async () => {
  const p = fakePolly(() => audioOut(12));
  const out = await createPollyTts({ region: 'ap-south-1', factory: p.factory }).synthesize({ text: '  500 रुपये उधार जोड़ दिया  ', language: 'hi-IN' });
  assert.deepEqual([p.calls[0].VoiceId, p.calls[0].Engine, p.calls[0].LanguageCode, p.calls[0].OutputFormat], ['Kajal', 'neural', 'hi-IN', 'mp3']);
  assert.equal(p.calls[0].Text, '500 रुपये उधार जोड़ दिया');
  assert.deepEqual([out.audio.length, out.contentType, out.isMock, out.provider], [12, 'audio/mpeg', false, 'polly']);
});
test('Polly: falls back to Aditi/standard when neural is unavailable; auth and throttling do not trigger the fallback', async () => {
  const p = fakePolly((i) => { if (i.Engine === 'neural') throw awsErr('EngineNotSupportedException', 400); return audioOut(); });
  const out = await createPollyTts({ region: 'r', factory: p.factory, sleep: noSleep }).synthesize({ text: 'ठीक है' });
  assert.deepEqual([out.voice, out.engine], ['Aditi', 'standard']); assert.equal(p.calls.length, 2);
  const auth = fakePolly(() => { throw awsErr('AccessDeniedException', 403); });
  await assert.rejects(createPollyTts({ region: 'r', factory: auth.factory, sleep: noSleep }).synthesize({ text: 'x' }), (e) => e.kind === 'auth');
  assert.equal(auth.calls.length, 1);
  const both = fakePolly(() => { throw awsErr('ValidationException', 400); });
  await assert.rejects(createPollyTts({ region: 'r', factory: both.factory, sleep: noSleep }).synthesize({ text: 'x' }), (e) => e.kind === 'bad_request');
  assert.equal(both.calls.length, 2);
});
test('Polly: input limits (empty text, language, long text truncated to the cost cap) and empty audio', async () => {
  const p = fakePolly(() => audioOut());
  const tts = createPollyTts({ region: 'r', factory: p.factory, maxChars: 50 });
  await assert.rejects(tts.synthesize({ text: '   ' }), (e) => e.kind === 'bad_request');
  await assert.rejects(tts.synthesize({ text: 'x', language: 'fr-FR' }), (e) => e.kind === 'bad_request');
  await tts.synthesize({ text: 'a'.repeat(500) });
  assert.equal(p.calls[0].Text.length, 50);
  const empty = fakePolly(() => ({ AudioStream: { transformToByteArray: async () => new Uint8Array(0) } }));
  await assert.rejects(createPollyTts({ region: 'r', factory: empty.factory, sleep: noSleep }).synthesize({ text: 'x' }));
});
test('mock TTS is a flagged silent wav, never presented as speech', async () => {
  const out = await createMockTts().synthesize({ text: 'hello' });
  assert.equal(out.isMock, true); assert.equal(out.contentType, 'audio/wav');
  assert.equal(out.audio.subarray(0, 4).toString(), 'RIFF'); assert.ok(out.audio.subarray(44).every((b) => b === 0));
});

// ---------------- queue ----------------
test('SQS adapter sends JSON bodies, retries throttling, and the local queue is flagged as non-durable', async () => {
  const sent = []; let fail = true;
  class Send { constructor(i) { this.input = i; } } class Attrs { constructor(i) { this.input = i; } }
  const factory = async () => ({ client: { async send(c) { if (c instanceof Send && fail) { fail = false; throw awsErr('ThrottlingException', 429); } sent.push(c.input); return { MessageId: 'm-1' }; } }, SendMessageCommand: Send, GetQueueAttributesCommand: Attrs });
  const q = createSqsQueue({ region: 'r', queueUrl: 'https://sqs.example/q', factory, sleep: noSleep });
  assert.deepEqual(await q.send({ type: 'daily' }), { id: 'm-1' });
  assert.equal(sent[0].MessageBody, '{"type":"daily"}'); assert.equal(await q.ping(), true);
  assert.throws(() => createSqsQueue({ region: 'r' }), (e) => e.kind === 'unconfigured');
  const lq = createLocalQueue(); await lq.send({ a: 1 });
  assert.equal(lq.isMock, true); const seen = []; assert.equal(await lq.drain((b) => seen.push(b)), 1); assert.deepEqual(seen, [{ a: 1 }]);
});

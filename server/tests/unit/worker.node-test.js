// The Lambda signer and the Express verifier are developed separately: this test proves they agree, and that failures are
// reported per message so SQS can retry them.
import './_env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
const { makeHandler } = await import('../../../infra/lambda/worker.mjs');
const { verifyJobRequest } = await import('../../src/services/jobAuth.js');

const SECRET = 'job-secret-'.padEnd(48, 'x');
const BODY = '{"type":"tick","scheduledFor":"2026-12-09T14:00:00Z"}';
const rec = (id, body = BODY) => ({ messageId: id, body });
const mk = (fetchFn, extra = {}) => { const logs = []; return { logs, h: makeHandler({ fetchFn, getSecret: async () => SECRET, apiBase: 'https://api.example.test/', log: (o) => logs.push(o), now: () => 1_800_000_000_000, ...extra }) }; };

test('worker signs the exact body and the Express verifier accepts it (cross-component contract)', async () => {
  let seen;
  const { h } = mk(async (url, init) => { seen = { url, init }; return { ok: true, status: 200 }; });
  assert.deepEqual(await h({ Records: [rec('m1')] }), { batchItemFailures: [] });
  assert.equal(seen.url, 'https://api.example.test/internal/jobs/run');
  assert.equal(seen.init.method, 'POST'); assert.equal(seen.init.body, BODY);
  const v = verifyJobRequest({ secret: SECRET, timestamp: seen.init.headers['x-sarathi-timestamp'], signature: seen.init.headers['x-sarathi-signature'], rawBody: seen.init.body, now: 1_800_000_000_000 });
  assert.equal(v.ok, true);
  assert.equal(verifyJobRequest({ secret: SECRET, timestamp: seen.init.headers['x-sarathi-timestamp'], signature: seen.init.headers['x-sarathi-signature'], rawBody: BODY + ' ', now: 1_800_000_000_000 }).ok, false);
});
test('worker reports ONLY failed messages (partial batch), for HTTP errors, network errors and poison messages', async () => {
  const { h, logs } = mk(async (url, init) => {
    if (init.body.includes('"boom"')) throw new Error('connect ECONNREFUSED');
    if (init.body.includes('"bad"')) return { ok: false, status: 500 };
    return { ok: true, status: 200 };
  });
  const out = await h({ Records: [rec('ok1'), rec('net', '{"type":"tick","x":"boom"}'), rec('http', '{"type":"tick","x":"bad"}'), rec('poison', 'not json'), rec('other', '{"type":"drop"}'), rec('ok2')] });
  assert.deepEqual(out.batchItemFailures.map((f) => f.itemIdentifier), ['net', 'http', 'poison', 'other']);
  assert.equal(logs.filter((l) => l.level === 'info').length, 2);
});
test('worker never logs the secret, the signature or the message body', async () => {
  const { h, logs } = mk(async () => ({ ok: false, status: 401 }));
  await h({ Records: [rec('m1')] });
  const text = JSON.stringify(logs);
  assert.ok(!text.includes(SECRET) && !text.includes('scheduledFor') && !/[a-f0-9]{64}/.test(text));
});
test('worker fetches the secret once per execution environment and fails closed without it', async () => {
  let fetched = 0; let calls = 0;
  const { h } = mk(async () => { calls += 1; return { ok: true, status: 200 }; }, { getSecret: async () => { fetched += 1; return SECRET; } });
  await h({ Records: [rec('a'), rec('b')] }); await h({ Records: [rec('c')] });
  assert.equal(fetched, 1); assert.equal(calls, 3);
  const noSecret = mk(async () => ({ ok: true, status: 200 }), { getSecret: async () => { throw new Error('AccessDenied'); } });
  assert.deepEqual((await noSecret.h({ Records: [rec('x')] })).batchItemFailures, [{ itemIdentifier: 'x' }]);
  assert.deepEqual(await h({}), { batchItemFailures: [] });
});
test('worker refuses to start with a bad configuration', () => {
  assert.throws(() => makeHandler({ apiBase: '', getSecret: async () => 'x' }), /API_BASE_URL/);
  assert.throws(() => makeHandler({ apiBase: 'ftp://x', getSecret: async () => 'x' }), /API_BASE_URL/);
  assert.throws(() => makeHandler({ apiBase: 'https://x' }), /getSecret/);
});
test('worker enforces a request timeout', async () => {
  const keepAlive = setInterval(() => {}, 25); // AbortSignal.timeout uses an unref'd timer; a real socket would keep the loop alive
  try {
    const { h } = mk((url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))), { timeoutMs: 20 });
    assert.equal((await h({ Records: [rec('slow')] })).batchItemFailures.length, 1);
  } finally { clearInterval(keepAlive); }
});

// Exercises the REAL chain code (append / init / verify) against a small in-memory stand-in for Prisma.
// This proves the hashing, linking and tamper-detection LOGIC; PostgreSQL behaviour (locks, uniqueness, jsonb) is covered
// by tests/integration/gateway.test.js, which needs a real database.
import './_env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
const { appendChained, initChain, verifyChain, chainHash, buildRecord } = await import('../../src/services/auditChain.js');
const { parseKeyring } = await import('../../src/utils/keyring.js');

function fakePrisma(legacyRows = []) {
  const logs = []; let head = null;
  const tx = {
    $executeRaw: async () => 0,
    $queryRaw: async () => legacyRows,
    auditLog: {
      create: async ({ data }) => { logs.push({ id: `id${logs.length}`, ...data }); },
      findMany: async ({ where, take }) => logs.filter((r) => r.businessId === where.businessId && r.seq != null && r.seq > where.seq.gt).sort((a, b) => (a.seq < b.seq ? -1 : 1)).slice(0, take),
    },
    auditChainHead: {
      findUnique: async () => (head ? { ...head } : null),
      create: async ({ data }) => { head = { ...data }; },
      update: async ({ data }) => { head = { ...head, ...data }; },
    },
  };
  return { ...tx, $transaction: async (fn) => fn(tx), _logs: logs, _head: () => head, _setHead: (h) => { head = h; } };
}
const K1 = parseKeyring(null, 'a'.repeat(40));
const K2 = parseKeyring(`k2:${'b'.repeat(40)},k1:${'a'.repeat(40)}`, null);
const rec = (i) => ({ businessId: 'b1', userId: 'u1', actorRole: 'OWNER', entity: 'Sale', entityId: `s${i}`, action: 'CREATE', after: { amount: '10.00', n: i }, source: 'MANUAL' });
async function build(n = 5, keys = K1, legacy = []) {
  const db = fakePrisma(legacy);
  await initChain(db, 'b1', keys);
  for (let i = 0; i < n; i += 1) await appendChained(db, db._head(), rec(i), keys);
  return db;
}

test('a fresh chain (genesis + appends) verifies; seq is contiguous from 1', async () => {
  const db = await build(5);
  assert.deepEqual(await verifyChain(db, 'b1', { keys: K1 }), { ok: true, checked: 6, lastSeq: '6', lastHash: db._head().lastHash });
  assert.deepEqual(db._logs.map((r) => Number(r.seq)), [1, 2, 3, 4, 5, 6]);
});
test('D1 editing a chained row is detected at that sequence number', async () => {
  const db = await build();
  db._logs[2].canonical = db._logs[2].canonical.replace('"CREATE"', '"DELETE"');
  const v = await verifyChain(db, 'b1', { keys: K1 });
  assert.equal(v.ok, false); assert.equal(v.firstBadSeq, '3'); assert.equal(v.reason, 'HASH_MISMATCH');
});
test('D1b editing a row column without touching the signed text is detected', async () => {
  const db = await build();
  db._logs[3].action = 'DELETE';
  assert.equal((await verifyChain(db, 'b1', { keys: K1 })).reason, 'FIELD_MISMATCH');
});
test('D2 a deleted middle row, a reordered link and a truncated tail are all detected', async () => {
  let db = await build(); db._logs.splice(2, 1);
  assert.equal((await verifyChain(db, 'b1', { keys: K1 })).reason, 'GAP');
  db = await build(); db._logs[3].prevHash = db._logs[1].hash;
  assert.equal((await verifyChain(db, 'b1', { keys: K1 })).reason, 'LINK_BROKEN');
  db = await build(); db._logs.pop();
  assert.equal((await verifyChain(db, 'b1', { keys: K1 })).reason, 'HEAD_MISMATCH');
});
test('rewriting a row AND recomputing its hash without the key is still detected (HMAC, not a bare hash)', async () => {
  const db = await build();
  const r = db._logs[2]; r.canonical = r.canonical.replace('"CREATE"', '"DELETE"');
  r.hash = chainHash(Buffer.from('attacker-guess'), r.prevHash, r.canonical);
  assert.notEqual((await verifyChain(db, 'b1', { keys: K1 })).ok, true);
});
test('a missing head means NOT_INITIALIZED, never "ok"', async () => {
  assert.equal((await verifyChain(fakePrisma(), 'b1', { keys: K1 })).reason, 'NOT_INITIALIZED');
});
test('key rotation: rows signed with the old key still verify while the old key stays in the ring; dropping it is detected', async () => {
  const db = await build(3, K1);
  await appendChained(db, db._head(), rec(99), K2); // new row signed with k2
  assert.equal((await verifyChain(db, 'b1', { keys: K2 })).ok, true);
  assert.deepEqual([...new Set(db._logs.map((r) => r.keyId))].sort(), ['k1', 'k2']);
  const onlyK2 = parseKeyring(`k2:${'b'.repeat(40)}`, null);
  assert.equal((await verifyChain(db, 'b1', { keys: onlyK2 })).reason, 'UNKNOWN_KEY');
});
test('D4 genesis commits to legacy rows: editing one afterwards is detected, an unchanged set verifies', async () => {
  const legacy = [{ id: 'l1', ts: '2026-01-01T00:00:00.000Z', entity: 'Sale', entityId: 's0', action: 'CREATE', userId: 'u1', source: 'MANUAL', before: '', after: '{"a":1}' }];
  const db = await build(2, K1, legacy);
  assert.equal(db._logs[0].action, 'GENESIS');
  assert.equal(JSON.parse(db._logs[0].canonical).after.legacyRowCount, 1);
  assert.equal((await verifyChain(db, 'b1', { keys: K1 })).ok, true);
  legacy[0].action = 'DELETE';
  assert.equal((await verifyChain(db, 'b1', { keys: K1 })).reason, 'LEGACY_DIGEST_MISMATCH');
});
test('initChain is idempotent', async () => {
  const db = await build(1);
  assert.equal((await initChain(db, 'b1', K1)).created, false);
  assert.equal(db._logs.length, 2);
});
test('records are canonical: key order and bigint/Date inputs do not change the signed bytes', () => {
  const at = new Date('2026-01-02T03:04:05.678Z');
  const a = buildRecord({ ...rec(1), seq: 7n, createdAt: at });
  const b = buildRecord({ createdAt: at, seq: 7, source: 'MANUAL', after: { n: 1, amount: '10.00' }, action: 'CREATE', entityId: 's1', entity: 'Sale', actorRole: 'OWNER', userId: 'u1', businessId: 'b1' });
  assert.equal(JSON.stringify(a, Object.keys(a).sort()), JSON.stringify(b, Object.keys(b).sort()));
  assert.equal(a.seq, '7'); assert.equal(a.createdAt, '2026-01-02T03:04:05.678Z');
});

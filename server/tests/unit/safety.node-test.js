// Pure safety-module tests. Run: node --test tests/unit/*.node-test.js  (no database, no network)
import './_env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
const { canonicalize, CanonicalError } = await import('../../src/utils/canonical.js');
const { buildEnvelope, sealEnvelope, verifySeal, openEnvelope, fixedDecimal, normalizeParams } = await import('../../src/gateway/intent.js');
const { evaluateApproval, gt } = await import('../../src/gateway/policy.js');
const { PERMISSIONS, can, ROLES, permissionsForIntent, settingsPermissionFor } = await import('../../src/gateway/permissions.js');
const { parseKeyring, approvalKeys, auditKeys } = await import('../../src/utils/keyring.js');

test('A8 canonicalize: deterministic over 1000 random key permutations', () => {
  const base = { z: '1', a: { y: [1 === 1, null, 'é'], b: 'x' }, m: 'q' };
  const want = canonicalize(base);
  for (let i = 0; i < 1000; i++) {
    const keys = Object.keys(base).sort(() => Math.random() - 0.5);
    const o = {}; for (const k of keys) o[k] = base[k];
    assert.equal(canonicalize(o), want);
  }
  assert.equal(want, '{"a":{"b":"x","y":[true,null,"é"]},"m":"q","z":"1"}');
});
test('A8 canonicalize: rejects numbers, undefined, NaN, Date, bigint, class instances', () => {
  for (const bad of [{ a: 1 }, { a: undefined }, { a: new Date() }, { a: 10n }, { a: new (class X {})() }, { a: () => 1 }]) {
    assert.throws(() => canonicalize(bad), CanonicalError);
  }
  assert.throws(() => canonicalize({ a: NaN }, { allowNumbers: true }), CanonicalError);
  assert.equal(canonicalize({ a: 5, b: 1.5, c: -0 }, { allowNumbers: true }), '{"a":5,"b":1.5,"c":0}');
});
test('A8 canonicalize: NFC normalisation makes composed/decomposed strings equal', () => {
  assert.equal(canonicalize({ n: 'e\u0301' }), canonicalize({ n: '\u00e9' }));
});
test('fixedDecimal rounds half-up without floating point', () => {
  assert.equal(fixedDecimal('500', 2), '500.00');
  assert.equal(fixedDecimal(500, 2), '500.00');
  assert.equal(fixedDecimal('0.005', 2), '0.01');
  assert.equal(fixedDecimal('0.004', 2), '0.00');
  assert.equal(fixedDecimal('1234567.891', 2), '1234567.89');
  assert.equal(fixedDecimal('.5', 3), '0.500');
  assert.equal(fixedDecimal('-2.5', 0), '-3');
  assert.throws(() => fixedDecimal('abc', 2));
  assert.throws(() => fixedDecimal('', 2));
});
const env1 = (params, op = 'ADD_CREDIT') => buildEnvelope({ businessId: 'b1', userId: 'u1', operation: op, params });
test('intent hash: same intent => same hash, numeric forms normalised', () => {
  const a = sealEnvelope(env1({ amount: 500, customerId: 'c1' })).hash;
  assert.equal(a, sealEnvelope(env1({ customerId: 'c1', amount: '500.00' })).hash);
  assert.equal(a, sealEnvelope(env1({ customerId: 'c1', amount: '500', note: undefined })).hash);
});
test('A2/A3 intent hash: ANY change to amount/customer/product/operation/user/business changes the hash', () => {
  const base = { amount: '500', customerId: 'c1', productId: 'p1', quantity: '2' };
  const h = (o) => sealEnvelope(o).hash;
  const ref = h(env1(base));
  assert.notEqual(ref, h(env1({ ...base, amount: '501' })));
  assert.notEqual(ref, h(env1({ ...base, customerId: 'c2' })));
  assert.notEqual(ref, h(env1({ ...base, productId: 'p2' })));
  assert.notEqual(ref, h(env1({ ...base, quantity: '3' })));
  assert.notEqual(ref, h(env1(base, 'RECORD_REPAYMENT')));
  assert.notEqual(ref, h(buildEnvelope({ businessId: 'b2', userId: 'u1', operation: 'ADD_CREDIT', params: base })));
  assert.notEqual(ref, h(buildEnvelope({ businessId: 'b1', userId: 'u2', operation: 'ADD_CREDIT', params: base })));
});
test('B1 verifySeal: tampered canonical bytes or wrong kid/hash are rejected; open returns only verified bytes', () => {
  const { canonical, hash, kid } = sealEnvelope(env1({ amount: '500', customerId: 'c1' }));
  assert.equal(verifySeal(canonical, hash, kid), true);
  assert.equal(verifySeal(canonical.replace('500.00', '900.00'), hash, kid), false);
  assert.equal(verifySeal(canonical, hash.replace(/./, (c) => (c === 'a' ? 'b' : 'a')), kid), false);
  assert.equal(verifySeal(canonical, hash, 'nope'), false);
  assert.equal(verifySeal(null, hash, kid), false);
  assert.equal(openEnvelope(canonical).params.amount, '500.00');
});
test('key rotation: previous key still verifies old seals, new seals use the current key', () => {
  const k1 = parseKeyring(null, 'a'.repeat(40));
  const k2 = parseKeyring(`k2:${'b'.repeat(40)},k1:${'a'.repeat(40)}`, null);
  const old = sealEnvelope(env1({ amount: '1' }), k1);
  assert.equal(verifySeal(old.canonical, old.hash, old.kid, k2), true);
  assert.equal(sealEnvelope(env1({ amount: '1' }), k2).kid, 'k2');
  assert.notEqual(approvalKeys.current.toString(), auditKeys.current.toString()); // separate keys per purpose
});
test('keyring: single secret containing ":" is kept intact', () => {
  assert.equal(parseKeyring(null, 'ab:cd:ef').current.toString(), 'ab:cd:ef');
});
test('normalizeParams drops undefined and converts Date/number', () => {
  const p = normalizeParams({ a: undefined, d: new Date('2026-01-02T03:04:05.678Z'), q: 2, amount: 10, ok: true });
  assert.deepEqual(p, { d: '2026-01-02T03:04:05.678Z', q: '2', amount: '10.00', ok: true });
});

// ---------------- policy ----------------
const S = { confirmThreshold: 10000, staffTxnLimit: 5000, voiceApprovalMax: 2000, stepUpThreshold: 100000 };
const ev = (o) => evaluateApproval({ channel: 'TAP', role: 'OWNER', operation: 'ADD_SALE', amount: '100.00', settings: S, ...o });
test('A6 policy: large amount needs typed amount; voice can never satisfy it', () => {
  assert.equal(ev({ amount: '15000.00' }).code, 'EXTRA_CONFIRM_REQUIRED');
  assert.equal(ev({ amount: '15000.00', evidence: { confirmAmount: '14999' } }).code, 'EXTRA_CONFIRM_REQUIRED');
  assert.equal(ev({ amount: '15000.00', evidence: { confirmAmount: '15,000' } }).ok, true);
  const v = ev({ channel: 'VOICE', amount: '15000.00', evidence: { voice: { isConfirmPhrase: true, confidence: 0.99 } } });
  assert.equal(v.ok, false); assert.equal(v.needsTap, true);
});
test('A7 policy: voice fails closed on missing/low confidence, ambiguous phrase, cap, duplicate', () => {
  const V = (voice, extra = {}) => ev({ channel: 'VOICE', amount: '500.00', evidence: { voice, ...extra }, ...extra.top });
  assert.equal(V({ isConfirmPhrase: true, confidence: 0.86 }).ok, true);
  assert.equal(V({ isConfirmPhrase: true, confidence: 0.84 }).code, 'VOICE_CONFIDENCE_REQUIRED');
  assert.equal(V({ isConfirmPhrase: true }).code, 'VOICE_CONFIDENCE_REQUIRED');
  assert.equal(V({ isConfirmPhrase: true, confidence: null }).code, 'VOICE_CONFIDENCE_REQUIRED');
  assert.equal(V({ isConfirmPhrase: true, confidence: NaN }).code, 'VOICE_CONFIDENCE_REQUIRED');
  assert.equal(V({ isConfirmPhrase: false, confidence: 0.99 }).code, 'AMBIGUOUS_APPROVAL');
  assert.equal(ev({ channel: 'VOICE', amount: '2000.01', evidence: { voice: { isConfirmPhrase: true, confidence: 0.99 } } }).code, 'VOICE_CAP_EXCEEDED');
  assert.equal(ev({ channel: 'VOICE', amount: '2000.00', evidence: { voice: { isConfirmPhrase: true, confidence: 0.99 } } }).ok, true);
  assert.equal(ev({ channel: 'VOICE', amount: '10.00', row: { duplicateWarning: true }, evidence: { voice: { isConfirmPhrase: true, confidence: 0.99 } } }).code, 'DUPLICATE_WARNING');
  assert.equal(ev({ channel: 'VOICE', amount: '10.00', settings: { ...S, voiceApprovalMax: 0 }, evidence: { voice: { isConfirmPhrase: true, confidence: 0.99 } } }).code, 'VOICE_CAP_EXCEEDED');
});
test('B2 policy: threshold is re-evaluated at confirm; stricter of stored/current wins', () => {
  assert.equal(ev({ amount: '6000.00', row: { requiresExtraConfirm: true } }).code, 'EXTRA_CONFIRM_REQUIRED'); // stored flag kept
  assert.equal(ev({ amount: '6000.00', settings: { ...S, confirmThreshold: 5000 } }).code, 'EXTRA_CONFIRM_REQUIRED'); // owner lowered it after propose
  assert.equal(ev({ amount: '6000.00' }).ok, true);
});
test('step-up: password required at/above threshold, wrong password distinguished, off when 0', () => {
  assert.equal(ev({ amount: '100000.00', evidence: { confirmAmount: '100000' } }).code, 'STEP_UP_REQUIRED');
  assert.equal(ev({ amount: '100000.00', evidence: { confirmAmount: '100000', stepUpAttempted: true } }).code, 'STEP_UP_FAILED');
  assert.equal(ev({ amount: '100000.00', evidence: { confirmAmount: '100000', stepUpVerified: true } }).ok, true);
  assert.equal(ev({ amount: '99999.99', evidence: { confirmAmount: '99999.99' } }).ok, true);
  assert.equal(ev({ amount: '500000.00', settings: { ...S, stepUpThreshold: 0 }, evidence: { confirmAmount: '500000' } }).ok, true);
});
test('R5 policy: staff ceiling', () => {
  assert.equal(ev({ role: 'STAFF', amount: '5000.00' }).ok, true);
  assert.equal(ev({ role: 'STAFF', amount: '5000.01' }).code, 'ELEVATED_APPROVAL_REQUIRED');
  assert.equal(ev({ role: 'MANAGER', amount: '9000.00' }).ok, true);
  assert.equal(ev({ role: 'STAFF', amount: '9000.00', settings: { ...S, staffTxnLimit: 0 } }).ok, true);
});
test('duplicate warning must be acknowledged', () => {
  assert.equal(ev({ row: { duplicateWarning: true } }).code, 'DUPLICATE_WARNING');
  assert.equal(ev({ row: { duplicateWarning: true }, evidence: { acknowledgeDuplicate: true } }).ok, true);
});
test('policy money compare is exact (no float)', () => { assert.equal(gt('0.30', '0.29'), true); assert.equal(gt('0.10', '0.10'), false); });

// ---------------- permissions (R1: independent literal copy of the approved matrix) ----------------
const MATRIX = {
  'sale.create': 'OMS', 'expense.create': 'OMA', 'credit.create': 'OMS', 'repayment.create': 'OMAS', 'transaction.undo': 'OM',
  'stock.in': 'OMS', 'stock.out': 'OM', 'stock.adjust': 'OM', 'product.create': 'OM', 'product.update': 'OM', 'product.delete': 'OM',
  'customer.create': 'OMS', 'customer.update': 'OM', 'customer.creditlimit.update': 'OM', 'customer.delete': 'OM',
  'dashboard.read': 'OMASV', 'ledger.read': 'OMASV', 'expense.read': 'OMA', 'customer.read': 'OMASV', 'inventory.read': 'OMASV',
  'report.read': 'OMA', 'export.csv': 'OMA', 'export.pdf': 'OMA', 'export.backup': 'O', 'audit.read': 'OMA', 'audit.verify': 'O', 'voice.use': 'OMAS',
  'settings.read': 'OMASV', 'settings.update.general': 'OM', 'settings.update.threshold': 'O', 'business.profile.update': 'OM', 'category.manage': 'OMA',
  'advisor.ask': 'OMASV', 'notification.read': 'OMASV', 'notification.manage': 'OM', 'integration.read': 'OM', 'integration.manage': 'O',
  'demo.load': 'O', 'demo.clear': 'O', 'member.list': 'OM', 'member.manage': 'O', 'killswitch.business.toggle': 'O', 'account.delete.request': 'O', 'self.account': 'OMASV',
};
const L = { OWNER: 'O', MANAGER: 'M', ACCOUNTANT: 'A', STAFF: 'S', VIEWER: 'V' };
test('R1 permission matrix equals the approved matrix for every role x permission', () => {
  assert.deepEqual(Object.keys(PERMISSIONS).sort(), Object.keys(MATRIX).sort());
  for (const [code, letters] of Object.entries(MATRIX)) for (const r of ROLES) assert.equal(can(r, code), letters.includes(L[r]), `${r} ${code}`);
  assert.equal(can('OWNER', 'not.a.permission'), false); // deny by default
  assert.equal(can('ROOT', 'sale.create'), false);
});
test('intent permissions include implied customer/product creation', () => {
  assert.deepEqual(permissionsForIntent('ADD_CREDIT', { createCustomer: true }), ['credit.create', 'customer.create']);
  assert.deepEqual(permissionsForIntent('ADD_STOCK', { createProduct: true }), ['stock.in', 'product.create']);
  assert.deepEqual(permissionsForIntent('NOPE'), []);
});
test('settings permission: threshold keys need owner', () => {
  assert.equal(settingsPermissionFor({ language: 'en' }), 'settings.update.general');
  for (const k of ['confirmThreshold', 'staffTxnLimit', 'voiceApprovalMax', 'stepUpThreshold', 'creditLimitMode']) assert.equal(settingsPermissionFor({ language: 'en', [k]: 1 }), 'settings.update.threshold');
});

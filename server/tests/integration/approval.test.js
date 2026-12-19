// SARATHI 2.0 approval protocol: hash binding, one-time use, expiry, tamper, voice rules, large amounts, step-up.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { prisma, resetDb, signup, addMember, mkCustomer, say, outstanding } from '../helpers.js';
import { env } from '../../src/config/env.js';

const confirm = (api, id, extra = {}) => api.post('/api/voice/confirm', { pendingActionId: id, ...extra });
const creditCount = (businessId) => prisma.creditTransaction.count({ where: { businessId } });
const propose = async (api, text = 'Ramesh ko 500 rupaye udhaar diya', session = 's-appr-0001', extra = {}) => (await say(api, text, session, extra)).body.data;

beforeEach(resetDb);
afterEach(() => { env.APPROVAL_HASH_MODE = 'log'; env.IDEMPOTENCY_MODE = 'log'; });

describe('A. hash-bound approval', () => {
  it('A1 concurrent confirms: exactly one ledger row, others get the stored result or a retryable 429', async () => {
    const { api, businessId } = await signup();
    const c = await mkCustomer(api, 'Ramesh');
    const d = await propose(api);
    const rs = await Promise.all(Array.from({ length: 20 }, () => confirm(api, d.pending.id, { payloadHash: d.pending.payloadHash })));
    expect(rs.every((r) => [200, 429].includes(r.status))).toBe(true);
    expect(rs.filter((r) => r.status === 200 && !r.body.data.replay)).toHaveLength(1);
    expect(await creditCount(businessId)).toBe(1);
    expect(await outstanding(api, c.id)).toBe(500);
  });
  it('A2 a stale card (old hash) cannot confirm an edited action', async () => {
    const { api, businessId } = await signup();
    await mkCustomer(api, 'Ramesh');
    const d = await propose(api);
    const edited = (await api.patch(`/api/voice/pending/${d.pending.id}`, { amount: 900 })).body.data;
    expect(edited.payloadHash).not.toBe(d.pending.payloadHash);
    const old = await confirm(api, d.pending.id, { payloadHash: d.pending.payloadHash });
    expect(old.status).toBe(409);
    const wrongHashOnNew = await confirm(api, edited.id, { payloadHash: d.pending.payloadHash });
    expect(wrongHashOnNew.body.error.code).toBe('APPROVAL_STALE');
    expect(await creditCount(businessId)).toBe(0);
    expect((await confirm(api, edited.id, { payloadHash: edited.payloadHash })).status).toBe(200);
  });
  it('A3a B1: executes ONLY from the verified canonical bytes (tampering the display payload column changes nothing)', async () => {
    const { api, businessId } = await signup();
    const c = await mkCustomer(api, 'Ramesh');
    const d = await propose(api);
    const row = await prisma.pendingAction.findUnique({ where: { id: d.pending.id } });
    await prisma.pendingAction.update({ where: { id: row.id }, data: { payload: { ...row.payload, amount: '90000' } } });
    expect((await confirm(api, row.id, { payloadHash: d.pending.payloadHash })).status).toBe(200);
    expect(await outstanding(api, c.id)).toBe(500);
    expect(await creditCount(businessId)).toBe(1);
  });
  it('A3b tampering the canonical bytes is detected and nothing is written', async () => {
    const { api, businessId } = await signup();
    await mkCustomer(api, 'Ramesh');
    const d = await propose(api);
    const row = await prisma.pendingAction.findUnique({ where: { id: d.pending.id } });
    await prisma.pendingAction.update({ where: { id: row.id }, data: { canonicalPayload: row.canonicalPayload.replace('500.00', '900.00') } });
    const r = await confirm(api, row.id, { payloadHash: d.pending.payloadHash });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('APPROVAL_TAMPERED');
    expect(await creditCount(businessId)).toBe(0);
    expect(await prisma.securityEvent.count({ where: { businessId, type: 'APPROVAL_REJECTED' } })).toBeGreaterThan(0);
  });
  it('A4 expiry is decided by the database clock', async () => {
    const { api, businessId } = await signup();
    await mkCustomer(api, 'Ramesh');
    const d = await propose(api);
    await prisma.pendingAction.update({ where: { id: d.pending.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    const r = await confirm(api, d.pending.id, { payloadHash: d.pending.payloadHash });
    expect(r.status).toBe(410);
    expect(await creditCount(businessId)).toBe(0);
  });
  it('A5 another user or another business cannot confirm', async () => {
    const owner = await signup('o');
    const other = await signup('x');
    await mkCustomer(owner.api, 'Ramesh');
    const manager = await addMember(owner, 'MANAGER');
    const d = await propose(owner.api);
    expect((await confirm(manager.api, d.pending.id)).body.error.code).toBe('WRONG_USER');
    expect((await confirm(other.api, d.pending.id)).status).toBe(404);
    expect(await creditCount(owner.businessId)).toBe(0);
  });
  it('legacy pending rows without a hash are refused as stale (they expire in 2 minutes anyway)', async () => {
    const { api, businessId } = await signup();
    await mkCustomer(api, 'Ramesh');
    const d = await propose(api);
    await prisma.pendingAction.update({ where: { id: d.pending.id }, data: { payloadHash: null, canonicalPayload: null, hashKeyId: null } });
    expect((await confirm(api, d.pending.id)).body.error.code).toBe('APPROVAL_STALE');
    expect(await creditCount(businessId)).toBe(0);
  });
  it('APPROVAL_HASH_MODE=enforce requires the hash; log mode (old clients) does not', async () => {
    const { api } = await signup();
    await mkCustomer(api, 'Ramesh');
    const d = await propose(api);
    env.APPROVAL_HASH_MODE = 'enforce';
    expect((await confirm(api, d.pending.id)).body.error.code).toBe('APPROVAL_HASH_REQUIRED');
    env.APPROVAL_HASH_MODE = 'log';
    expect((await confirm(api, d.pending.id)).status).toBe(200);
  });
  it('B4 the same idempotency key with a different utterance is rejected, never answered with the old card', async () => {
    const { api } = await signup();
    await mkCustomer(api, 'Ramesh');
    const key = 'key-b4-0000000001';
    const first = await say(api, 'Ramesh ko 500 rupaye udhaar diya', 's-b4-00001', { idempotencyKey: key });
    expect(first.status).toBe(200);
    const same = await say(api, 'Ramesh ko 500 rupaye udhaar diya', 's-b4-00001', { idempotencyKey: key });
    expect(same.body.data.pending.id).toBe(first.body.data.pending.id);
    const other = await say(api, 'Ramesh ko 900 rupaye udhaar diya', 's-b4-00001', { idempotencyKey: key });
    expect(other.status).toBe(422);
    expect(other.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });
});

describe('B. voice approval fails closed', () => {
  it('A7 "haan" needs an ASR confidence >= 0.85; missing or low confidence needs a tap', async () => {
    const { api, businessId } = await signup();
    await mkCustomer(api, 'Ramesh');
    await propose(api, undefined, 's-v-000001');
    for (const extra of [{}, { asrConfidence: 0.5 }, { asrConfidence: 0.84 }]) {
      const r = await say(api, 'haan', 's-v-000001', extra);
      expect(r.body.data.state).toBe('awaiting_confirmation');
      expect(r.body.data.needsTap).toBe(true);
    }
    expect(await creditCount(businessId)).toBe(0);
    const ok = await say(api, 'haan', 's-v-000001', { asrConfidence: 0.95 });
    expect(ok.body.data.state).toBe('completed');
    expect(await creditCount(businessId)).toBe(1);
  });
  it('voice cannot approve above the voice cap even with high confidence; a tap can', async () => {
    const { api, businessId } = await signup();
    await mkCustomer(api, 'Ramesh');
    const d = await propose(api, 'Ramesh ko 2500 rupaye udhaar diya', 's-v-000002');
    const r = await say(api, 'haan', 's-v-000002', { asrConfidence: 0.99 });
    expect(r.body.data.needsTap).toBe(true);
    expect(await creditCount(businessId)).toBe(0);
    expect((await confirm(api, d.pending.id, { payloadHash: d.pending.payloadHash })).status).toBe(200);
  });
  it('an ambiguous phrase is never an approval', async () => {
    const { api, businessId } = await signup();
    await mkCustomer(api, 'Ramesh');
    await propose(api, undefined, 's-v-000003');
    await say(api, 'haan haan shayad', 's-v-000003', { asrConfidence: 0.99 });
    expect(await creditCount(businessId)).toBe(0);
  });
  it('a stale expectedPayloadHash from the client forces a tap', async () => {
    const { api, businessId } = await signup();
    await mkCustomer(api, 'Ramesh');
    await propose(api, undefined, 's-v-000004');
    const r = await say(api, 'haan', 's-v-000004', { asrConfidence: 0.99, expectedPayloadHash: 'a'.repeat(64) });
    expect(r.body.data.needsTap).toBe(true);
    expect(await creditCount(businessId)).toBe(0);
  });
});

describe('C. large transactions', () => {
  it('A6 above the confirm threshold the typed amount is required (tap), and must match exactly', async () => {
    const { api, businessId } = await signup();
    await mkCustomer(api, 'Ramesh');
    const d = await propose(api, 'Ramesh ko 15000 rupaye udhaar diya', 's-l-000001');
    expect(d.pending.requiresExtraConfirm).toBe(true);
    expect((await say(api, 'haan', 's-l-000001', { asrConfidence: 0.99 })).body.data.needsTap).toBe(true);
    expect((await confirm(api, d.pending.id, { payloadHash: d.pending.payloadHash })).body.error.code).toBe('EXTRA_CONFIRM_REQUIRED');
    expect((await confirm(api, d.pending.id, { payloadHash: d.pending.payloadHash, confirmAmount: '14999' })).status).toBe(409);
    expect(await creditCount(businessId)).toBe(0);
    expect((await confirm(api, d.pending.id, { payloadHash: d.pending.payloadHash, confirmAmount: '15,000' })).status).toBe(200);
  });
  it('B2 the threshold is re-evaluated at confirm time with the CURRENT setting', async () => {
    const { api, businessId } = await signup();
    await mkCustomer(api, 'Ramesh');
    const d = await propose(api, 'Ramesh ko 6000 rupaye udhaar diya', 's-l-000002');
    expect(d.pending.requiresExtraConfirm).toBe(false);
    expect((await api.put('/api/settings', { confirmThreshold: 5000 })).status).toBe(200);
    expect((await confirm(api, d.pending.id, { payloadHash: d.pending.payloadHash })).body.error.code).toBe('EXTRA_CONFIRM_REQUIRED');
    expect(await creditCount(businessId)).toBe(0);
  });
  it('step-up: password re-entry is required at the step-up threshold; wrong password is refused', async () => {
    const { api, businessId } = await signup();
    await mkCustomer(api, 'Ramesh');
    const d = await propose(api, 'Ramesh ko 150000 rupaye udhaar diya', 's-l-000003');
    expect(d.pending.requiresStepUp).toBe(true);
    const base = { payloadHash: d.pending.payloadHash, confirmAmount: '150000' };
    expect((await confirm(api, d.pending.id, base)).body.error.code).toBe('STEP_UP_REQUIRED');
    const bad = await confirm(api, d.pending.id, { ...base, stepUpPassword: 'wrong-password' });
    expect(bad.body.error.code).toBe('STEP_UP_FAILED');
    expect(bad.status).not.toBe(401); // 401 would make the client try to refresh its session
    expect(await creditCount(businessId)).toBe(0);
    expect((await confirm(api, d.pending.id, { ...base, stepUpPassword: 'Password@123' })).status).toBe(200);
  });
});

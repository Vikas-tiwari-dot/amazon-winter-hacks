import { test, expect } from '@playwright/test';
import { registerOwner, post, authed, API } from './helpers.js';

// A client built before SARATHI 2.0 sends no Idempotency-Key, no payloadHash and confirms by id only.
test('old-client calls still work while the rollout modes are "log"', async ({ request }) => {
  const owner = await registerOwner(request);
  const sale = await post(request, owner.token, '/sales', { amount: 100 }, false);
  expect(sale.status()).toBe(201);
  expect(Object.keys((await sale.json()).data).sort()).toEqual(['sale', 'warnings']);
  const c = (await (await post(request, owner.token, '/customers', { name: 'Ramesh' }, false)).json()).data;
  const u = await request.post(`${API}/voice/understand`, { ...authed(owner.token), data: { text: 'Ramesh ko 500 rupaye udhaar diya', sessionId: 'e2e-session-1' } });
  const pending = (await u.json()).data.pending;
  const done = await request.post(`${API}/voice/confirm`, { ...authed(owner.token), data: { pendingActionId: pending.id } });
  expect(done.status()).toBe(200);
  expect(Number((await (await request.get(`${API}/customers/${c.id}`, authed(owner.token))).json()).data.outstanding)).toBe(500);
});

test('retrying the same request with the same Idempotency-Key never double-saves', async ({ request }) => {
  const owner = await registerOwner(request);
  const headers = { ...authed(owner.token).headers, 'Idempotency-Key': 'e2e-retry-key-0000001' };
  const rs = await Promise.all([1, 2, 3].map(() => request.post(`${API}/sales`, { headers, data: { amount: 77 } })));
  expect(rs.every((r) => [201, 429].includes(r.status()))).toBe(true);
  const list = (await (await request.get(`${API}/sales`, authed(owner.token))).json()).data;
  expect(list.items.filter((s) => Number(s.amount) === 77)).toHaveLength(1);
  const reuse = await request.post(`${API}/sales`, { headers, data: { amount: 78 } });
  expect(reuse.status()).toBe(422);
});

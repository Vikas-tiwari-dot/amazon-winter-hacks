import { test, expect } from '@playwright/test';
import { registerOwner, post, authed, API, loginUi, skipOnboarding } from './helpers.js';

test('kill switch: owner turns entries off, a banner appears, writes are refused (503), reads work, then back on', async ({ page, request }) => {
  const owner = await registerOwner(request);
  await loginUi(page, owner.tokens);
  await page.goto('/safety');
  await skipOnboarding(page);
  if (!page.url().includes('/safety')) await page.goto('/safety');
  await page.getByRole('button', { name: /saari entries band karein/i }).click();
  await expect(page.getByTestId('writes-disabled-banner')).toBeVisible();
  const blocked = await post(request, owner.token, '/sales', { amount: 10 });
  expect(blocked.status()).toBe(503);
  expect((await blocked.json()).error.code).toBe('WRITES_DISABLED');
  expect((await request.get(`${API}/dashboard/summary`, authed(owner.token))).status()).toBe(200);
  await page.getByRole('button', { name: /dobara chalu karein/i }).click();
  await expect(page.getByTestId('writes-disabled-banner')).toBeHidden();
  expect((await post(request, owner.token, '/sales', { amount: 10 })).status()).toBe(201);
});

test('audit check reports a healthy chain', async ({ page, request }) => {
  const owner = await registerOwner(request);
  await post(request, owner.token, '/sales', { amount: 25 });
  await loginUi(page, owner.tokens);
  await page.goto('/safety');
  await skipOnboarding(page);
  if (!page.url().includes('/safety')) await page.goto('/safety');
  await page.getByRole('button', { name: /jaanchein/i }).click();
  await expect(page.getByTestId('verify-result')).toContainText(/sahi hai/i);
});

test('staff role: no reports/export access, sale ceiling enforced, owner sees the team page', async ({ page, request }) => {
  const owner = await registerOwner(request);
  const email = `staff${Date.now()}@e2e.example`;
  expect((await post(request, owner.token, '/members', { email, name: 'Staff One', role: 'STAFF', password: 'Password@123' })).status()).toBe(201);
  const login = (await (await request.post(`${API}/auth/login`, { data: { email, password: 'Password@123' } })).json()).data;
  expect((await request.get(`${API}/export`, authed(login.accessToken))).status()).toBe(403);
  expect((await request.get(`${API}/reports/daily`, authed(login.accessToken))).status()).toBe(403);
  const over = await post(request, login.accessToken, '/sales', { amount: 6000 });
  expect(over.status()).toBe(403);
  expect((await over.json()).error.code).toBe('ELEVATED_APPROVAL_REQUIRED');
  expect((await post(request, login.accessToken, '/sales', { amount: 100 })).status()).toBe(201);
  await loginUi(page, { accessToken: login.accessToken, refreshToken: login.refreshToken });
  await page.goto('/');
  await skipOnboarding(page);
  await expect(page.getByRole('navigation', { name: /main navigation/i }).first().getByRole('link', { name: /reports/i })).toHaveCount(0);
  await loginUi(page, owner.tokens);
  await page.goto('/team');
  await expect(page.getByTestId(`member-${email}`)).toBeVisible();
});

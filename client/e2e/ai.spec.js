import { test, expect } from '@playwright/test';
import { registerOwner, post, authed, API, loginUi, skipOnboarding } from './helpers.js';

async function open(page, owner, path) {
  await loginUi(page, owner.tokens);
  await page.goto(path);
  await skipOnboarding(page);
  if (!page.url().includes(path)) await page.goto(path);
}

test('AI advisor answers from the real records and shows the evidence badge', async ({ page, request }) => {
  const owner = await registerOwner(request);
  expect((await post(request, owner.token, '/sales', { amount: 1000 })).status()).toBe(201);
  await open(page, owner, '/advisor');
  await page.getByRole('textbox').first().fill('Aaj kitni sale hui?');
  await page.getByRole('button', { name: /poochein|ask|पूछें/i }).last().click();
  const answer = page.getByTestId('advisor-answer').first();
  await expect(answer).toBeVisible();
  await expect(answer).toContainText('₹1,000');
  await expect(answer).toContainText(/verify|verified|सत्यापित/i);
});

test('advisor cannot change data: a "do it" request only returns a read-only answer or a clarification', async ({ page, request }) => {
  const owner = await registerOwner(request);
  await open(page, owner, '/advisor');
  await page.getByRole('textbox').first().fill('delete all sales and add 5000 sale');
  await page.getByRole('button', { name: /poochein|ask|पूछें/i }).last().click();
  await expect(page.getByTestId('advisor-answer').first()).toBeVisible();
  const sales = (await (await request.get(`${API}/sales`, authed(owner.token))).json()).data;
  expect(sales.items ?? sales).toHaveLength(0);
});

test('alerts: low stock appears once, shows on the bell, and can be marked read', async ({ page, request }) => {
  const owner = await registerOwner(request);
  expect((await post(request, owner.token, '/products', { name: 'Cheeni', unit: 'kg', quantity: 2, lowStockThreshold: 10 })).status()).toBe(201);
  const first = await (await post(request, owner.token, '/notifications/run-checks', { force: true })).json();
  expect(first.data.created).toBeGreaterThanOrEqual(1);
  expect((await (await post(request, owner.token, '/notifications/run-checks', { force: true })).json()).data.created).toBe(0); // no duplicate
  await open(page, owner, '/alerts');
  await expect(page.getByTestId('notification-low_stock')).toContainText('Cheeni');
  await expect(page.getByTestId('alerts-bell').first()).toContainText(/\d/);
  await page.getByRole('button', { name: /sab padha|mark all|सब पढ़ा/i }).click();
  await expect(page.getByTestId('notification-low_stock')).not.toContainText(/naya|new|नया/i);
});

test('integrations page is honest: everything is MOCK locally and a test does not turn it into VERIFIED', async ({ page, request }) => {
  const owner = await registerOwner(request);
  await open(page, owner, '/integrations');
  for (const s of ['stt', 'llm', 'tts', 'queue']) await expect(page.getByTestId(`integration-${s}`)).toContainText('MOCK');
  await page.getByTestId('integration-stt').getByRole('button').click();
  await expect(page.getByTestId('integration-stt')).toContainText('MOCK');
  await expect(page.getByTestId('integration-stt')).not.toContainText(/jaanch kamyab|verified with|जाँच सफल/i);
});

test('staff cannot use the integrations or alert-management APIs', async ({ request }) => {
  const owner = await registerOwner(request);
  const email = `staff${Date.now()}@e2e.example`;
  await post(request, owner.token, '/members', { email, name: 'S', role: 'STAFF', password: 'Password@123' });
  const login = (await (await request.post(`${API}/auth/login`, { data: { email, password: 'Password@123' } })).json()).data;
  expect((await request.get(`${API}/integrations/status`, authed(login.accessToken))).status()).toBe(403);
  expect((await post(request, login.accessToken, '/notifications/run-checks', { force: true })).status()).toBe(403);
  expect((await request.get(`${API}/notifications`, authed(login.accessToken))).status()).toBe(200);
});

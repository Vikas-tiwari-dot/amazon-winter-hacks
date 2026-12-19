import { test, expect } from '@playwright/test';
import { registerOwner, post, authed, API, loginUi, installFakeSpeech, skipOnboarding } from './helpers.js';

async function openVoice(page, owner) {
  await installFakeSpeech(page);
  await loginUi(page, owner.tokens);
  await page.goto('/voice');
  await skipOnboarding(page);
  if (!page.url().includes('/voice')) await page.goto('/voice');
}
const speak = async (page, text, confidence) => { await page.evaluate(([t, c]) => window.__speak(t, c), [text, confidence]); await page.getByTestId('mic-button').click(); };
const outstanding = async (request, owner, id) => Number((await (await request.get(`${API}/customers/${id}`, authed(owner.token))).json()).data.outstanding);

test('voice udhaar: spoken command shows a card, nothing is saved until Confirm, then it is saved', async ({ page, request }) => {
  const owner = await registerOwner(request);
  const c = (await (await post(request, owner.token, '/customers', { name: 'Ramesh' })).json()).data;
  await openVoice(page, owner);
  await speak(page, 'Ramesh ko 500 rupaye udhaar diya', 0.95);
  const confirm = page.getByTestId('confirm-pending');
  await expect(confirm).toBeVisible();
  expect(await outstanding(request, owner, c.id)).toBe(0); // proposed, NOT saved
  await confirm.click();
  await expect(confirm).toBeHidden();
  expect(await outstanding(request, owner, c.id)).toBe(500);
});

test('voice "haan" with low confidence is NOT an approval; a tap on the card is', async ({ page, request }) => {
  const owner = await registerOwner(request);
  const c = (await (await post(request, owner.token, '/customers', { name: 'Suresh' })).json()).data;
  await openVoice(page, owner);
  await speak(page, 'Suresh ko 300 rupaye udhaar diya', 0.95);
  await expect(page.getByTestId('confirm-pending')).toBeVisible();
  await speak(page, 'haan', 0.4);
  await expect(page.getByTestId('confirm-pending')).toBeVisible(); // still waiting
  expect(await outstanding(request, owner, c.id)).toBe(0);
  await page.getByTestId('confirm-pending').click();
  await expect(page.getByTestId('confirm-pending')).toBeHidden();
  expect(await outstanding(request, owner, c.id)).toBe(300);
});

test('voice "haan" with high confidence confirms a small amount', async ({ page, request }) => {
  const owner = await registerOwner(request);
  const c = (await (await post(request, owner.token, '/customers', { name: 'Mahesh' })).json()).data;
  await openVoice(page, owner);
  await speak(page, 'Mahesh ko 200 rupaye udhaar diya', 0.95);
  await expect(page.getByTestId('confirm-pending')).toBeVisible();
  await speak(page, 'haan', 0.95);
  await expect(page.getByTestId('confirm-pending')).toBeHidden();
  expect(await outstanding(request, owner, c.id)).toBe(200);
});

test('a large amount must be re-typed before Confirm is enabled, and voice cannot approve it', async ({ page, request }) => {
  const owner = await registerOwner(request);
  const c = (await (await post(request, owner.token, '/customers', { name: 'Dinesh' })).json()).data;
  await openVoice(page, owner);
  await speak(page, 'Dinesh ko 15000 rupaye udhaar diya', 0.95);
  const confirm = page.getByTestId('confirm-pending');
  await expect(confirm).toBeVisible();
  await expect(confirm).toBeDisabled();
  await speak(page, 'haan', 0.99);
  expect(await outstanding(request, owner, c.id)).toBe(0);
  await page.getByLabel('Type the amount again').fill('15000');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(confirm).toBeHidden();
  expect(await outstanding(request, owner, c.id)).toBe(15000);
});

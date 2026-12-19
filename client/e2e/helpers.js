import { expect } from '@playwright/test';

export const API = process.env.E2E_API_URL || 'http://localhost:4000/api';
const idem = () => ({ 'Idempotency-Key': `e2e-${Math.random().toString(36).slice(2)}-${Date.now()}` });
let n = 0;

export async function registerOwner(request, label = 'e2e') {
  n += 1;
  const email = `${label}${Date.now()}${n}@e2e.example`;
  const r = await request.post(`${API}/auth/register`, { data: { email, password: 'Password@123', name: `Owner ${label}`, shopName: `Shop ${label}` } });
  expect(r.status()).toBe(201);
  const d = (await r.json()).data;
  return { email, password: 'Password@123', token: d.accessToken, tokens: { accessToken: d.accessToken, refreshToken: d.refreshToken } };
}
export const authed = (token, extra = {}) => ({ headers: { Authorization: `Bearer ${token}`, ...extra } });
export async function post(request, token, path, data, withKey = true) {
  return request.post(`${API}${path}`, { data, ...authed(token, withKey ? idem() : {}) });
}
export async function loginUi(page, tokens) {
  await page.addInitScript((t) => localStorage.setItem('sarathi.tokens', JSON.stringify(t)), tokens);
}
export async function skipOnboarding(page) {
  if (page.url().includes('/onboarding')) {
    const skip = page.getByRole('button', { name: /baad mein|skip/i });
    if (await skip.count()) await skip.first().click();
  }
}
// A fake Web Speech API. __speak(transcript, confidence) queues what the next mic tap will "hear".
export async function installFakeSpeech(page) {
  await page.addInitScript(() => {
    window.__next = { transcript: '', confidence: 0.95 };
    window.__speak = (transcript, confidence) => { window.__next = { transcript, confidence }; };
    class FakeSR {
      start() {
        setTimeout(() => {
          this.onstart?.();
          const alt = { transcript: window.__next.transcript, confidence: window.__next.confidence };
          const res = [alt]; res.isFinal = true;
          this.onresult?.({ resultIndex: 0, results: [res] });
          setTimeout(() => this.onend?.(), 20);
        }, 50);
      }
      stop() { this.onend?.(); }
      abort() { this.onend?.(); }
    }
    window.SpeechRecognition = FakeSR; window.webkitSpeechRecognition = FakeSR;
  });
}

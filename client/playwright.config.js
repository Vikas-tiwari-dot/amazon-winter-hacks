// End-to-end tests against a RUNNING stack (docker compose up --build  ->  web on :8080, api on :4000).
// Run:  cd client && npm i -D @playwright/test && npx playwright install chromium && E2E_BASE_URL=http://localhost:8080 npx playwright test
// Real microphone input cannot be automated; the voice specs inject a fake SpeechRecognition that returns a chosen
// transcript and confidence. Real-device voice QA stays manual (docs/MANUAL_QA.md).
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: process.env.E2E_BASE_URL || 'http://localhost:8080', trace: 'retain-on-failure', permissions: ['microphone'] },
});

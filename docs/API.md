# API additions (AI, speech, advisor, notifications, integrations, jobs)

All responses use the existing envelope `{ success, data, error: { code, message, details? } }`. All routes below need `Authorization: Bearer <access token>` except `/internal/jobs/run`. The role/permission table is in `server/src/gateway/permissions.js`. Earlier additions (members, security, kill switch, idempotency, approvals) are in `docs/COMPATIBILITY.md` and `docs/SECURITY.md`.

## Speech
| Method & path | Permission | Notes |
|---|---|---|
| `GET /api/integrations/capabilities` | `settings.read` | `{ stt: 'browser'\|'server', tts: 'browser'\|'server', minConfidence, languages, mode }`. The client keeps the browser's own speech unless this says `server` (real AWS enabled). |
| `POST /api/voice/transcribe?lang=hi-IN\|en-IN&rate=16000&stream=0\|1` | `voice.use` | Body = raw 16-bit mono PCM (`application/octet-stream`, <= 1 MB, <= 30 s). JSON reply `{ text, confidence, lowConfidence, provider, isMock, language }`. With `stream=1`: `text/event-stream` with `event: partial` `{text}`, then `event: final` (same fields as the JSON) or `event: error` `{code,message}`. `confidence: null` = unknown (never reported as perfect); `lowConfidence` is true for null or below `ASR_MIN_CONFIDENCE`. Dev/test only: the MOCK recogniser accepts an `x-mock-transcript` header; without it MOCK returns `503 STT_UNCONFIGURED`, never a made-up transcript. |
| `POST /api/voice/speak` `{ text (<=600), language: 'hi-IN'\|'en-IN' }` | `voice.use` | Returns audio bytes (`audio/mpeg`) and `X-Sarathi-Voice`. If TTS is MOCK: `503 TTS_NOT_CONFIGURED` (the browser voice is used instead). |
| `POST /api/voice/understand` (existing) | `voice.use` | New optional fields: `asrConfidence` (0-1), `asrSource` (`browser`\|`server`), `inputMode`, `expectedPayloadHash`. For `asrSource: server` below the minimum confidence the reply is `state: "info"` with `data: { transcript, lowConfidence: true }` and **nothing is proposed**. |
Errors: `STT_*`/`TTS_*` + kind (`BAD_REQUEST` 400, `EMPTY` 422, `THROTTLED` 503, `TIMEOUT` 504, `AUTH`/`NETWORK`/`SERVICE` 502, `UNCONFIGURED`/`SDK_MISSING` 503) with a plain message; AWS details never leave the server. `AI_BUDGET_EXCEEDED` 429 when `AI_DAILY_CALL_LIMIT` is reached.

## Advisor (read-only)
`GET /api/advisor/suggestions` → `{ language, questions[] }`.
`POST /api/advisor/ask` `{ question (1-300), language?: 'hi'\|'hinglish'\|'en' }` (permission `advisor.ask`) →
```json
{ "answer": "Aaj ki sale ₹1,000 rahi (1 entries).", "tool": "sales_summary", "period": "today", "understood": true, "grounded": true,
  "evidence": [{ "tool": "sales_summary", "args": {"period":"today"}, "asOf": "2026-12-09T10:00:00Z", "source": "postgres", "rowCount": 1, "result": {"sales":"1000.00","salesCount":1} }],
  "provider": "rules", "narrated": false }
```
`understood:false` returns suggestions and no numbers. `allowed:false` when the caller's role may not use the chosen tool (staff/viewer cannot use expense/profit tools). Tools: `sales_summary, expense_summary, business_summary, top_products, top_udhaar, outstanding_total, overdue_customers, low_stock, unusual_expenses`. A model, when enabled, may only choose one of these names (strict schema); it never writes SQL, never supplies numbers, and cannot reach any write path (enforced by an architecture test).

## Notifications
| Method & path | Permission | Notes |
|---|---|---|
| `GET /api/notifications?unread=true&limit=30` | `notification.read` | Items are filtered by the caller's role (profit/expense alerts are hidden from staff/viewer). |
| `GET /api/notifications/unread-count` | `notification.read` | `{ count }` |
| `POST /api/notifications/:id/read`, `POST /api/notifications/read-all` | `notification.read` | Tenant-scoped (404 for other businesses). Read state is shared by the business. |
| `POST /api/notifications/run-checks` `{ force?, async? }` | `notification.manage` (owner, manager) | Runs the checks now. `async:true` enqueues a tick through the configured queue (SQS in AWS mode). Repeats create no duplicates. |
Types: `low_stock, overdue, unusual_expense, daily_summary, udhaar_reminder, weekly_summary`. Dedupe: `UNIQUE(businessId, dedupeKey)` + `ON CONFLICT DO NOTHING`.
Settings (general permission): `alertLowStock, alertOverdue, alertDailySummary, alertUnusualExpense, overdueDays (15), dailySummaryHour (20, IST), unusualExpenseMultiplier (2), unusualExpenseMin (500)`.

## Integrations
`GET /api/integrations/status` (`integration.read`: owner, manager) → `{ mode, region, issues[], services: [{ service, provider, status, isMock, verification }], budget: { usedToday, dailyLimit } }`. `status` is `MOCK` (nothing is sent to AWS), `CONFIGURED_UNVERIFIED`, `VERIFIED` (a real call succeeded) or `FAILED`.
`POST /api/integrations/test/{stt|llm|tts|queue}` (`integration.manage`: owner) performs one minimal real call (mocks report `{ ok:true, mock:true }` and stay `MOCK`).

## Internal (machine to machine)
`POST /internal/jobs/run` body `{ "type": "tick", "scheduledFor": "<ISO>" }`, headers `x-sarathi-timestamp` (ms) and `x-sarathi-signature` = hex HMAC-SHA256(`INTERNAL_JOB_SECRET`, `${timestamp}.${exactBody}`). Rejects stale (> 5 min), tampered or unsigned requests with 401 and records `JOB_AUTH_FAILED`; fails closed when no secret is configured. One run per UTC hour (`JobRun.jobKey`), idempotent notifications. It performs no financial writes.

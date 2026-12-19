# SARATHI Voice

> **"Bolo, aur hisaab ho jaye."** A voice-first AI business assistant for small Indian shopkeepers.
> Speak in Hindi, Hinglish or English to record sales, expenses, udhaar (customer credit), repayments and stock, and to ask for reports.

Nothing the assistant understands is ever saved until you confirm it. A failed operation is never shown as successful.

---

## 0. Quick start with Docker (no other steps)

```bash
docker compose up --build        # first run builds the images (a few minutes)
```

Open **http://localhost:5173** and log in with the seeded demo account **`demo@sarathi.example` / `Demo@12345`** (demo data is flagged and can be cleared in Settings).
`docker compose up` starts three containers: **db** (PostgreSQL 16), **api** (applies the database schema, seeds the demo account, then starts Express on :4000) and **web** (nginx serving the React PWA and proxying `/api` to the API, so there is no CORS setup). Nothing needs to be installed or configured; every setting has a working default. Optional: copy `.env.example` to `.env` to add `GROQ_API_KEY` / `GROQ_MODEL` (without them the rule-based Hinglish parser handles voice).

Check the core flow end to end once the stack is up (Node 18+, no install):

```bash
node scripts/smoke.mjs           # health -> login -> voice command -> confirm -> balance +100 -> undo
```

Notes: the microphone needs `localhost` or HTTPS (works on http://localhost:5173). Stop with `docker compose down` (add `-v` to also wipe the database). The JWT secrets in `docker-compose.yml` are **development defaults**; set your own for any real deployment.

## 1. Verification status (read this first)

| Area | Status |
|---|---|
| Number / date / unit normalizer, control words, name matching, intent schema, mocked-Groq pipeline, rule parser | **Run and passing** (`npm run test:unit`, 105 tests, no database needed) |
| HTTP wiring (auth required on every private route, validation, CORS, helmet, 404/400 envelopes) | **Run and passing** (Prisma mocked) |
| Client: production build, PWA service worker + manifest, voice state machine (15 tests), formatters | **Run and passing** (`npm test`, `npm run build`) |
| Database-backed code (Prisma schema, auth, ops, voice workflow, reports, demo data) and the **27 + 34 integration tests** that cover your 20 required cases | **Written but NOT executed by the author.** The build sandbox could not download Prisma's engine binaries (the Prisma CLI itself needs them), so no Prisma query has ever run in my environment. Run `npm test` in `server/` on your machine (needs PostgreSQL). Expect to fix a few small issues on the first run and tell me the failing test names. |
| `docker compose up` | **Config written and partly verified, but the full stack was NOT started** (no Docker in the build sandbox). Verified with the same files: both `npm ci` installs from the lockfiles, the client production build, the API booting in production mode and passing the compose healthcheck command, and the shipped `nginx.conf` serving the app, SPA fallback, manifest and proxying `/api` (via `nginx -t` and live requests). Not verified: the image builds, Prisma engine download, `prisma db push` and the seed inside the container. Run `node scripts/smoke.mjs` after `docker compose up` to prove the core flow. |
| Real microphone / speech synthesis on real devices | **Not tested** (impossible in CI). Use `docs/MANUAL_QA.md`. |
| Groq model accuracy | **Not measured.** Only the rule-based fallback has a measured score (see §8). |

## 2. Features

Voice assistant (hi-IN / en-IN speech, text fallback, editable transcript, confirmation card, slot filling, follow-ups, undo, hands-free mode) · Dashboard · Sales · Expenses · Udhaar (khata ledger, reminders, credit limits, overdue) · Inventory (aliases such as cheeni = sugar = चीनी, stock movements, low-stock alerts) · Reports (daily / weekly / monthly / custom range, CSV + PDF, "Sunao" read-aloud) · Customer directory · Settings · Onboarding with demo data · PWA (installable, offline shell) · Audit log · Business-level data isolation.

## 3. Architecture

```
 Browser (React PWA)                                   Server (Node + Express 5)                    External
 ┌──────────────────────────┐   HTTPS / JSON envelope  ┌───────────────────────────────────┐
 │ Web Speech API (STT/TTS) │                          │ routes -> validate (Zod)          │
 │ voice state machine      │ ───────────────────────► │   -> services (ops, voice, ...)   │
 │ pages / components       │   { success, data,       │ ai/: normalizer -> control words  │──► Groq API
 │ axios + token refresh    │     error }              │      -> LLM or rule parser        │   (server-side
 └──────────────────────────┘                          │      -> Zod schema -> matching    │    key only)
                                                       │ pending actions (2 min expiry)    │
                                                       │ ops: DB transaction + audit log   │──► PostgreSQL
                                                       └───────────────────────────────────┘    (Prisma)
```

**Voice pipeline:** transcript → deterministic normalizer (numbers, dates, units, Devanagari→Roman) → deterministic control words (haan / nahi / undo ...) → Groq structured extraction (or rule parser if Groq is unavailable) → strict Zod validation + amount cross-check → customer / product matching → **PendingAction** → explicit confirm → one DB transaction + audit log. The LLM output is never executed; it is data that must pass validation and confirmation.

### Where this differs from the master prompt (and why)
- **No separate `controllers/` folder.** Route files hold thin handlers; all logic is in `services/`. Fewer files, same separation.
- **`bcryptjs`** instead of native `bcrypt` (same algorithm, no native build step on Render/Windows).
- **Express 5** (async errors reach the error handler without wrappers) and **Zod 4**.
- **Prisma pinned to 6.19** (Prisma 7+ changes the client/config model).
- Added intent `GET_REPAYMENTS` ("Aaj kaun kaun se customers ne paise diye?") and endpoints `PATCH /api/voice/pending/:id`, `/api/reports/range`, `/api/categories`, `POST /api/auth/change-password`.
- Voice replies come in Hinglish, English and Hindi (Devanagari). The UI is translated into the same three; nothing else is claimed.

## 4. Tech stack
React 19, Vite, Tailwind CSS 4, React Router, Axios, Recharts (lazy), Lucide, i18next, vite-plugin-pwa · Node 20+, Express 5, Prisma 6 + PostgreSQL, JWT (access + rotating refresh), bcryptjs, Zod, helmet, cors, express-rate-limit, pino · Groq API (server-side, `GROQ_MODEL` from env) · Vitest + Supertest.

## 5. Prerequisites
Node.js 20+ (22 tested), npm 10+, PostgreSQL 14+ (local or Neon). macOS zsh commands below; on Windows use PowerShell/Git Bash (`copy` instead of `cp`).

## 6. Installation

```bash
# 1) database (local example; or use a Neon URL)
createdb sarathi && createdb sarathi_test

# 2) server
cd server
cp .env.example .env            # then edit DATABASE_URL, secrets, GROQ_*
npm install                     # also runs `prisma generate`
npx prisma migrate dev --name init   # creates + applies the first migration (commit prisma/migrations!)
npm run db:seed                 # optional: demo@sarathi.example / Demo@12345 + flagged demo data
npm run dev                     # http://localhost:4000

# 3) client (new terminal)
cd client
cp .env.example .env
npm install
npm run dev                     # http://localhost:5173  (Vite proxies /api to :4000)
```

> **Create the first migration (non-Docker workflow).** The repository ships `schema.prisma` but not `prisma/migrations/` (the author's sandbox could not run Prisma's migration engine). Run `npx prisma migrate dev --name init` once and **commit the generated `server/prisma/migrations/` folder** - production deploys use `prisma migrate deploy`.

### Environment variables
`server/.env.example`

| Variable | Purpose |
|---|---|
| `NODE_ENV`, `PORT`, `LOG_LEVEL` | runtime |
| `CORS_ORIGINS` | comma-separated allow-list of frontend origins |
| `DATABASE_URL` | PostgreSQL URL |
| `TEST_DATABASE_URL` | **separate** DB used by `npm test` (reset on every run; URL must contain "test") |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | ≥ 32 chars each (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`) |
| `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL_DAYS` | `15m`, `30` |
| `GROQ_API_KEY`, `GROQ_MODEL` | optional; without both, the rule-based parser is used. Pick a currently supported model at console.groq.com/docs/models |

`client/.env.example`: `VITE_API_URL` (empty in dev; your Render URL in production).

## 7. Running tests

```bash
cd server
npm run test:unit      # no database needed: normalizer, control, matching, LLM pipeline, rules, HTTP wiring
npm test               # everything incl. DB integration tests (needs PostgreSQL + TEST_DATABASE_URL)
cd ../client
npm test               # voice state machine + formatters
```

Your 20 required cases map to: 1 `core › registration and login` · 2 sales · 3 expenses · 4–5 udhaar/repayment (₹500 → ₹200 → ₹300) · 6–7 stock in/out · 8 low stock · 9–10 voice questions · 11 `unconfirmed … never save` · 12 cancel · 13 idempotency (incl. simultaneous confirms) · 14 tenant isolation · 15 expiry (410) · 16 ₹10,000+ extra confirmation (voice + manual) · 17 undo/reversal · 18 normalizer · 19 malicious LLM output · 20 similar names.

## 8. Voice usage guide

Tap the mic (the greeting plays, then it listens), speak, check the **confirmation card**, then say "haan" or tap Confirm. You can always type instead.

| You say | Result |
|---|---|
| "Aaj Ramesh ko 500 rupaye ka samaan udhaar diya" | card: *Ramesh ke naam par ₹500 udhaar add kar doon?* |
| "Suresh ne 200 rupaye wapas kar diye" | repayment card (refused if > outstanding) |
| "Aaj 2000 rupaye ki sale hui" / "Aaj 300 rupaye ka kharcha hua" / "Bijli ka bill 1500 rupaye pay kiya" | sale / expense cards (category guessed) |
| "Cheeni ke 20 packet aaye hain" / "Chawal ke 2 packet bik gaye" / "Tel ka stock 10 litre kar do" | stock in / out / set |
| "Aaj ki sale kitni hui?", "Is mahine ka total kharcha batao", "Aaj ka estimated profit kitna hai?" | spoken answers (no confirmation needed: read-only) |
| "Ramesh ka total udhaar kitna hai?", "Sabse zyada udhaar kis customer ka hai?", "Kaun se products ka stock kam hai?", "Cheeni ka bhaav kitna hai?" | spoken answers |
| "Ramesh ka reminder bhejo" | WhatsApp message + `wa.me` link; **never auto-sent** |
| "Haan / Nahi / Nahi, 600 rupaye / Undo / Pichla wala hatao / Dobara bolo / Madad / Bas" | control |
| Follow-ups: "Aur Suresh ka?", "Wahi amount Sunita ko bhi" | use the previous turn in the session |

**Safety rules:** every write needs explicit confirmation · amounts above the threshold (default ₹10,000, configurable) need a tap **and** the amount typed/spoken again - voice "haan" alone is refused · pending actions expire in 2 minutes · the same action within 60 s shows a warning · repayments cannot exceed the outstanding · negative stock is blocked · deleting customers/products by voice is refused · undo creates a reversal entry (24 h window), nothing is deleted.

**Measured accuracy:** the rule-based fallback scores 31/31 on the author's own labeled Hinglish/Hindi/English set (`server/tests/unit/rules.test.js`). That set was written by the same person who wrote the parser, so treat it as a regression check, not as real-world accuracy. Groq accuracy is not measured; to measure it, add utterances to `LABELED` and run them with a real key.

**Browser support & limits:** speech recognition needs the Web Speech API (Chrome / Edge / Android Chrome work best; Safari is partial; Firefox has none → text mode). Accuracy depends on browser, device, language and noise. Hinglish is recognised through the `hi-IN` model and may arrive in Devanagari - the normalizer handles both. The browser's recognizer may send audio to the browser vendor's service.

## 9. API (all under `/api`, envelope `{ success, data, error: { code, message, details? } }`)

Auth required (`Authorization: Bearer <accessToken>`) on everything except Health and the Auth endpoints marked *public*.

**Health** `GET /health`
**Auth** *(public)* `POST /auth/register` · `POST /auth/login` · `POST /auth/refresh` · `POST /auth/logout` · `POST /auth/forgot-password` · `POST /auth/reset-password` | `GET /auth/me` · `POST /auth/change-password`
**Business** `GET|PUT /business` · `POST|DELETE /business/demo-data` · `GET|PUT /settings` · `GET|POST /categories` · `DELETE /categories/:id` · `GET /export` · `DELETE /account` · `GET /audit?page&entity`
**Dashboard** `GET /dashboard/summary?days=7|30&lang`
**Customers** `GET|POST /customers` (`search, sort=name|outstanding|recent, filter=pending|overdue, archived, page, pageSize`) · `GET|PUT|DELETE /customers/:id` (delete blocked with `HAS_HISTORY`; archive via `PUT {archived:true}`) · `GET /customers/:id/ledger?format=json|csv|pdf|text` · `GET /customers/:id/reminder?lang`
**Sales** `GET|POST /sales` · `GET /sales/:id`
**Expenses** `GET|POST /expenses`
**Udhaar** `GET|POST /credits` · `POST /credits/repayment`
**Inventory** `GET|POST /products` · `GET|PUT|DELETE /products/:id` · `GET /products/:id/movements` · `POST /inventory/movement` · `GET /inventory/low-stock`
**Transactions** `POST /transactions/:id/undo` body `{ kind: "sale"|"expense"|"credit"|"stock", confirm: true }` · `GET /audit`
**Voice** `POST /voice/understand` `{ text, sessionId?, language?, idempotencyKey?, selection? }` → `{ state, message, pending?, choices?, data?, needsTap? }` · `POST /voice/confirm` `{ pendingActionId, confirmAmount?, acknowledgeDuplicate? }` · `POST /voice/cancel` · `PATCH /voice/pending/:id` (edit before confirming) · `GET /voice/history`
**Reports** `GET /reports/daily?date` · `/weekly?date` · `/monthly?month=YYYY-MM` · `/range?from&to` · `/export?from&to&format=csv|pdf`

Manual write endpoints (`/sales`, `/expenses`, `/credits*`) apply the same extra-confirmation rule: above the threshold send `confirmAmount` equal to the amount, otherwise `409 EXTRA_CONFIRM_REQUIRED`.
Notable codes: `ACTION_EXPIRED` (410), `ALREADY_EXECUTED`, `ACTION_CANCELLED`, `DUPLICATE_WARNING`, `REPAYMENT_EXCEEDS_OUTSTANDING`, `INSUFFICIENT_STOCK`, `HAS_HISTORY`, `ACCOUNT_LOCKED` (429).

## 10. Security notes
Zod validation on every endpoint · `businessId` comes only from the signed JWT and every query is scoped by it · bcrypt (cost 12) · access token 15 min + rotating refresh tokens with reuse detection · lockout after 5 failed logins (15 min) · rate limits (global, stricter on auth and voice) · helmet, CORS allow-list · Groq key server-side only · logs redact passwords/tokens/auth headers and never contain transcripts · LLM output is schema-validated, amount cross-checked against the spoken numbers, and can never write on its own · prompt-injection defence (transcript is passed as JSON data, system prompt forbids following it) · CSV export neutralises formula injection · money is `Decimal` (never floats) · the API is never cached by the service worker.
Known gaps: tokens live in `localStorage` (an httpOnly-cookie refresh token is a recommended hardening); password reset has **no email provider** - in production the token is only logged server-side until you plug a mailer in at `services/auth.js` (marked `TODO(email provider)`).

## 11. Deployment (Vercel + Render + Neon)
1. **Neon:** create a project, copy the pooled connection string → `DATABASE_URL`.
2. Run `npx prisma migrate dev --name init` locally once and commit `server/prisma/migrations/`.
3. **Render:** New → Blueprint → select the repo (`render.yaml`). Set `DATABASE_URL`, `CORS_ORIGINS` (your Vercel URL), `GROQ_API_KEY`, `GROQ_MODEL`. Secrets are generated. Health check: `/api/health`.
4. **Vercel:** import the repo, root directory `client`, framework Vite, env `VITE_API_URL=https://<your-render-service>.onrender.com`. `client/vercel.json` handles SPA routing.
5. Open the Vercel URL, register, finish onboarding, test the mic on HTTPS (microphones require HTTPS except on localhost).

## 12. Troubleshooting
| Problem | Fix |
|---|---|
| `Invalid environment configuration` on start | fill `server/.env` (secrets ≥ 32 chars, `DATABASE_URL`) |
| `@prisma/client did not initialize` | run `npx prisma generate` in `server/` |
| Tables missing in production | you did not commit `prisma/migrations/` (§6). Docker handles this itself (`prisma db push` when there are no migrations) |
| `docker compose up` fails at `npm ci` / Prisma download | the build needs internet access to download Prisma's engines; check proxy/VPN |
| API container unhealthy | `docker compose logs api` (schema push or env error); then `docker compose up` again |
| Port 5173 / 4000 / 5432 busy | stop the other process or change the left side of the `ports:` mapping |
| CORS error in the browser | add the exact frontend origin to `CORS_ORIGINS` |
| Mic button disabled | browser lacks speech recognition → use the text box; on HTTP (non-localhost) mics are blocked |
| "Session expire" loops | clear localStorage key `sarathi.tokens`; check server clock and secrets |
| Voice always says "samajh nahi aaya" | check the language selector; try the text box to see the parsed result; add the customer/product first |
| Groq errors | the app silently falls back to the rule parser; check `GROQ_MODEL` is a currently supported model |

## 13. Roadmap
Verified real-device QA & Groq accuracy benchmark · email provider for password reset · httpOnly refresh cookie · more Indian UI/voice languages (add a dictionary in `client/src/i18n` and a locale in `utils/speech.js`) · bill/receipt PDF for sales · recurring-expense reminders (notifications) · merge-duplicate-customers helper · chemist module (batch/expiry) · multi-user roles per shop.

## 14. UI design
Pastel glassmorphism: soft pink/lilac gradient background, frosted-glass cards, pill buttons and inputs, pink message bubbles, and a glossy **voice orb** (`components/Orb.jsx`, pure CSS) that is a pink glass sphere when idle and turns into a glowing aqua sphere on a dark stage while listening. White text sits only on the 600+ brand shades to keep WCAG AA contrast; animations respect `prefers-reduced-motion`.

## 15. Project structure
```
sarathi-voice/
  client/   public/ (icons, favicon)  src/{components,pages,layouts,hooks,services,context,utils,i18n}  vercel.json
  server/   prisma/{schema.prisma,seed.js}  src/{config,routes,middleware,services,validators,utils,ai}  tests/{unit,integration}
  docker-compose.yml   scripts/smoke.mjs   docs/MANUAL_QA.md   render.yaml   README.md
  (server/Dockerfile + docker-entrypoint.sh, client/Dockerfile + nginx.conf)
```


## SARATHI 2.0 safety layer
Nothing is saved until the user approves, every approval is bound to the exact parameters shown, and every write goes through one guarded gateway (per-business lock, kill switch, verification, tamper-evident audit). Read these before deploying:
- `docs/DEPLOYMENT.md` — Vercel + Render + Neon, in order, with rollback
- `docs/RECOVERY_RUNBOOK.md` — owner recovery, kill switches, audit failures, key loss, deletion policy
- `docs/COMPATIBILITY.md` — rollout modes and every behaviour change
- `docs/SECURITY.md` — what is and is not guaranteed
- `docs/AGENT_CONTRACT.md` — Express ⇄ AI service contract
- `docs/BUILD_STATUS.md` — **exactly what was executed and what was not**
Roles: Owner, Manager, Accountant, Staff, Viewer (Team page). Entries can be frozen from the Safety page. New env vars are in `server/.env.example`.
Tests: `cd server && npm run test:node` (no database needed), `npm run test:unit`, `npm test` (needs Postgres), `cd ../client && npm test`, and `npx playwright test` against a running stack (see `client/playwright.config.js`).


## AI, voice and alerts (AWS-ready, runs locally without AWS)
Modes (`INTEGRATION_MODE`): **LOCAL_MOCK** (default, no credentials: browser speech + offline rule parser, mocks are labelled MOCK) or **AWS** (Transcribe, Bedrock, Polly, SQS). Per-service overrides let you enable one AWS service at a time; see `server/.env.example`, `docs/AWS_CREDENTIALS.md`, `docs/AWS_DEPLOYMENT.md`, `docs/API.md`, `docs/KNOWN_LIMITATIONS.md`.
```bash
# run locally (no AWS needed)
docker compose up --build                          # full stack, LOCAL_MOCK
# or without Docker:  cd server && cp .env.example .env && npm ci && npx prisma migrate deploy && npm run dev
#                     cd client && npm ci && npm run dev
# tests that need nothing installed beyond Node/Python
cd server && npm run test:node                     # 86 logic tests (adapters with fake AWS clients, advisor, alerts, audit chain, worker)
cd client && npm run test:node                     # PCM/SSE utilities
python3 infra/validate_template.py && (cd infra && python3 -m unittest test_validate_template)
cd server && npm run check:schema                  # schema.prisma vs migrations
# tests that need PostgreSQL / a browser
cd server && npm test && npm run test:unit         # integration + vitest suites
cd client && npm test && npm run build && npx playwright test
```
New screens: **AI Advisor**, **Alerts** (bell in the header), **Integrations** (owner/manager), plus Team and Safety. Pre-event notice: `PRE_EVENT_NOTICE.md`.
## Team Twin Sparks

- Vikas Tiwari — Team Lead
- Yashi Verma — Team Member
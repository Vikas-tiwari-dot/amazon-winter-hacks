# BUILD STATUS (SARATHI 2.0 safety layer + AWS integration phase)

Author's environment: Node 22, Python 3.12, **no network, no `npm install`, no PostgreSQL, no Prisma CLI, no Docker, no browser, no AWS account.**
This file separates what was **executed and observed** from what is **written but never run**. Nothing in the second list may be called "tested".
Test-only stand-ins used for the executed tests (kept OUTSIDE the repository): minimal `pino` and `dotenv` modules, because those packages could not be installed.

## 1. Executed, result observed
| Check | Result |
|---|---|
| Server `node --test tests/unit/*.node-test.js` | **86 passed, 0 failed** (safety 20 · integrations 21 · ai 22 · auditchain 10 · agent 7 · worker 6) |
| ↳ what they cover | canonicalizer, intent HMAC and key rotation, approval policy (voice confidence/cap, large amount, step-up, staff ceiling), full 5-role × 44-permission matrix; **Transcribe / Bedrock / Polly / SQS adapters with fake SDK clients** (request shape, partial/final handling, confidence, retries, timeouts, error mapping, fallbacks, missing-SDK message); config validation; **strict AI-output validation through the real `extractWithLlm`** (hallucinated tools, extra fields, injections, one repair retry); advisor routing/answers (the five required questions in Hinglish, Devanagari and English), role gating, grounding, optional-narration guard, budget; alert rules and dedupe keys; job HMAC auth; scheduler; the real audit-chain code against an in-memory stand-in; Lambda worker ↔ Express HMAC contract; architecture tests that the advisor/adapters/job code cannot reach the write path |
| Client `node --test src/utils/*.node-test.js` | **5 passed** (PCM downsampling/conversion, SSE parser) |
| `python3 infra/validate_template.py` | **0 errors** (32 resources, 18 parameters) · `python3 -m unittest test_validate_template`: **7 passed** (mutation tests: dangling refs, misplaced Fn::Equals, wildcard IAM, hard-coded region/account/key, public DB, unencrypted store, IMDSv1, world-open port) |
| `python3 server/scripts/check_schema_migrations.py` | **consistent**: 21 models, 9 enums, 253 columns (types, nullability, unique indexes, enums). Mutation-checked for nullability, type and phantom-column drift. Index removal from `schema.prisma` only is NOT detected |
| Static analysis | 114 server files: 0 unresolved imports/exports, 0 syntax errors · 49 client files: 0 import problems, 0 esbuild transform errors |
Bugs these checks found and I fixed: SQS throttling was not retried; a YAML scalar error in the template; `Fn::Equals` used as a property value; `$${}` instead of `${!}` in UserData; container access to the instance role (IMDS hop limit); Prisma rejects plain `null` for Json columns (silent loss of some security events/usage rows); intent envelope version was a JS number; low-confidence reply shape.

## 2. Written, NOT executed (needs PostgreSQL / `npm ci` / Docker / a browser / AWS)
| Item | Size | Why not run |
|---|---|---|
| Database-backed integration tests | **74 new** (approval 16, rbac 11, gateway 22, compat 4, **ai 21**) + 61 baseline (3 intentionally modified) | need Postgres + Prisma client |
| Playwright end-to-end | **14** tests (`client/e2e`) | no browser; real microphone cannot be automated (a fake SpeechRecognition is injected) |
| Migrations (3) + rollback files | `20261206120000_p0_safety`, `…120100_gateway_guards`, `20261209120000_notifications_agent_jobs` | hand-written, **never applied, never diffed by `prisma migrate diff`**; rehearse with `server/scripts/verify-migration.sh` on a scratch DB |
| Express routes/services that import Prisma, Express | all `routes/*.js`, `services/*` DB code | not importable without dependencies; syntax and imports statically checked only |
| Frontend screens (Advisor, Alerts+bell, Integrations, Team, Safety, server-speech hook) | | never rendered; `vite build` not run |
| Docker Compose / Dockerfiles / nginx change | | Docker unavailable |
| CloudFormation/SAM stack, worker Lambda deploy | | no AWS; template validated structurally only |
| **Every real AWS call** (Transcribe, Bedrock, Polly, SQS, EventBridge, Secrets Manager, KMS) | | no credentials |

## 3. Feature status
**Implemented (code present; logic covered by the executed tests above):** AWS adapters with `LOCAL_MOCK`/`AWS` modes and honest MOCK labelling; startup config validation; Transcribe streaming adapter with partial/final handling and confidence-aware clarification; Bedrock chat adapter behind strict Zod validation; Polly Kajal/Aditi with fallback; read-only AI advisor (9 verified tools, role-gated, tenant-scoped, grounded); proactive alerts with DB-level duplicate prevention; idempotent hourly job runner, HMAC-authenticated internal endpoint, local scheduler; SQS queue adapter; AI usage log + daily budget; Prisma models + migration (+ rollback); all the safety-layer items (roles, HMAC approvals, idempotency, audit chain, security events, kill switch, step-up, soft delete, rate limits, validation); CloudFormation/SAM stack with least-privilege IAM, KMS, Secrets Manager, EventBridge→SQS→Lambda, alarms; frontend screens in Hindi/Hinglish/English with loading/empty/error/success states.
**Partially implemented:** server speech (utterance-level, not live-streaming mic audio); frontend i18n (Team/Safety are Hinglish-only); infrastructure (single instance/AZ, never deployed); Playwright coverage of the AWS speech path (impossible without AWS).
**Not implemented:** Python Strands agent service; SNS/email/WhatsApp delivery; Step Functions; Cognito; hard-purge of deleted accounts; external signed audit checkpoints; AudioWorklet capture; per-user read state for notifications.

## 4. AWS readiness
**Ready for credentials (code + config + docs):** Transcribe, Bedrock, Polly, SQS, EventBridge Scheduler, Lambda worker, Secrets Manager, KMS, CloudWatch alarms, EC2/RDS/CloudFront stack.
**Actually connected and verified against real AWS: none.** The Integrations page shows `VERIFIED` only after a real call succeeds.

## 5. Acceptance criteria
| Criterion | Status |
|---|---|
| Frontend production build | **NOT RUN** |
| Backend tests | pure/logic tests **86/86 pass**; database-backed tests **NOT RUN** |
| Prisma schema/migrations validate | **NOT validated by Prisma**; consistency script passes |
| Docker services start, health checks | **NOT RUN** |
| Real AWS integrations | **NOT VERIFIED** |
| Deployment instructions complete | yes: `docs/AWS_DEPLOYMENT.md`, `docs/AWS_CREDENTIALS.md` |
| Production ready | **No.** Ready for a staging rehearsal after: `npm ci`, run all suites on Postgres, `vite build`, `docker compose up`, rehearse migrations on a scratch DB, deploy the stack to a test account, press every Integrations test button, run Playwright. |

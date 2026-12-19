# Deployment: Vercel (client) + Render (API) + Neon (PostgreSQL)

Everything here is **additive**. Nothing drops or rewrites existing tables or rows. Do the steps in order; each has a stop condition.
Commands marked **[you]** need your credentials/consoles and were not run by the author of this change.

## 0. Before you touch production
1. **Verify a backup you can restore.** Neon: create a *branch* of production (instant copy-on-write) and keep it for the soak period; also run `pg_dump "$DIRECT_URL" -Fc -f sarathi-pre-p0.dump` **[you]** and test `pg_restore` into a scratch database. *Stop if you cannot restore it.*
2. **Run the rehearsal on a scratch DB** (never production): `SCRATCH_DATABASE_URL=postgresql://.../sarathi_scratch ./server/scripts/verify-migration.sh` **[you]**. It applies the migrations to a copy of the baseline, proves no existing row changes, then proves rollback. *Stop on any FAIL.*
3. **Preflight (read-only) against production**: `cd server && DATABASE_URL="<prod direct url>" npm run db:preflight` **[you]**. Read the output:
   - *businesses with more than one user*: the backfill makes **every** existing user an OWNER. If any shop has staff who must not be owners, fix their roles right after step 6.
   - *PostgreSQL version* must be 13 or newer (`gen_random_uuid`, `hashtextextended`). Neon is fine.
4. Run the existing test-suite once on a networked machine so you have a baseline: `cd server && npm ci && npm test && npm run test:unit && npm run test:node` and `cd ../client && npm ci && npm test && npm run build` **[you]**.

## 1. Secrets (Render)
The blueprint (`render.yaml`) generates `APPROVAL_HMAC_SECRET` and `AUDIT_HMAC_SECRET` once. **Copy both into your password manager immediately.**
- Losing `AUDIT_HMAC_SECRET` makes the existing audit chain unverifiable. Rotating = `AUDIT_HMAC_KEYS=newKid:newSecret,k1:<old>`; **never delete an old audit key**.
- `ALLOW_DEV_KEYS` must NOT be set on Render. In production the server refuses to boot without proper keys (>= 32 chars, no "dev-only"/"change-me").
- JWT secrets and `GROQ_API_KEY` are unchanged.

## 2. Neon connection
Use the **direct (non-pooled)** connection string for `DATABASE_URL` on Render (Prisma migrations take advisory locks that PgBouncer's transaction pooling does not support). The app's own locks are transaction-scoped and also work through a pooler, so you may later switch the *runtime* URL to the pooled endpoint (`?pgbouncer=true&connection_limit=5`) **if** you also keep a direct URL for migrations (requires adding `directUrl` to `schema.prisma`; not done here to keep existing setups working).

## 3. Roll out in this order (rollout modes keep the old client working)
Default modes on Render after this change: `IDEMPOTENCY_MODE=log`, `APPROVAL_HASH_MODE=log`, `AUDIT_CHAIN_MODE=log`, `RBAC_MODE=enforce`.

| Step | Action | Verify | Stop if |
|---|---|---|---|
| 4 | Merge/deploy the **API** (Render runs `prisma migrate deploy`: migrations `20261206120000_p0_safety` and `20261206120100_gateway_guards`) | `GET /api/health` 200; log shows migrations applied; every existing user has a membership: `SELECT count(*) FROM "User" u LEFT JOIN "BusinessMembership" m ON m."userId"=u.id WHERE m.id IS NULL;` returns 0 | health fails or count > 0 |
| 5 | Enable the **business/system kill switch for a minute** if you want a quiet window (`npm run ops:kill-switch off`), then create the audit chains: `cd server && npm run audit:genesis` **[you]** | output "N created"; `npm run audit:verify` exits 0 | any FAIL |
| 6 | `npm run ops:kill-switch on` (if you turned it off). Set Render env `AUDIT_CHAIN_MODE=enforce` and redeploy | register a test business, record a sale, `GET /api/security/audit-verify` returns `ok:true` | writes return 503 `AUDIT_NOT_INITIALIZED` (some business has no chain: re-run step 5) |
| 7 | Deploy the **client** to Vercel (auto-update PWA: users pick it up on next load) | Login, voice flow, manual sale, Team and Safety pages | any flow broken |
| 8 | **Soak** (>= 14 days, or until access logs show no requests without `Idempotency-Key`). Then set `IDEMPOTENCY_MODE=enforce` and `APPROVAL_HASH_MODE=enforce` | old clients get a clear 400; new client unaffected | support tickets about failed saves |
| 9 | Guards: leave `gateway_guard_enforce` unset (shadow mode: the DB only logs a WARNING if code writes outside the gateway). After a clean soak check Render/Neon logs for `sarathi gateway guard (shadow)`; if none, enforce: `INSERT INTO "SystemFlag"(key,value,"updatedAt") VALUES('gateway_guard_enforce',true,now()) ON CONFLICT (key) DO UPDATE SET value=true;` **[you]** | normal traffic works | any guard exception in logs: set the flag to `false` immediately |
| 10 | Later release (after the old image can no longer be rolled back to): apply `server/prisma/contract/004_contract_AFTER_SOAK.sql` as a normal migration and update `schema.prisma` as described in that file | | |

### Least-privilege database roles (recommended, **[you]**)
`server/prisma/ops/roles.sql` documents the migration role vs runtime role (runtime role cannot UPDATE/DELETE the audit log). Neon allows creating roles in its console/SQL editor; managed tiers that do not will simply skip this hardening. Run `prisma migrate deploy` with the migration role's URL and run the API with the runtime role's URL.

## 4. Rollback and forward recovery
- **App bug / bad deploy:** redeploy the previous Render image/commit. The migrations are backward compatible (new columns are nullable/defaulted) so the old code runs unchanged. If the gateway guards were set to *enforce* and the old image trips them, set `gateway_guard_enforce` to false first.
- **Need to remove the guards:** `psql "$DIRECT_URL" -f server/prisma/rollback/20261206120100_gateway_guards.down.sql` (data untouched).
- **Full schema rollback** (`...p0_safety.down.sql`) **drops the new tables/columns and the data in them** (memberships, audit chain, idempotency, security events). Use only for a failed rehearsal. In production prefer forward fixes; if you must, take a backup first.
- **Emergency write freeze:** `npm run ops:kill-switch off` (system-wide) or the owner's Safety page (one business).

## 5. Configuration reference
| Variable | Default | Meaning |
|---|---|---|
| `APPROVAL_HMAC_SECRET` / `APPROVAL_HMAC_KEYS` | required in prod | signs each action's exact parameters |
| `AUDIT_HMAC_SECRET` / `AUDIT_HMAC_KEYS` | required in prod | signs the audit chain; never drop old keys |
| `IDEMPOTENCY_MODE` | `log` | `off`/`log`/`enforce`: require `Idempotency-Key` on writes |
| `APPROVAL_HASH_MODE` | `log` | require the card's `payloadHash` on confirm |
| `AUDIT_CHAIN_MODE` | `log` | `enforce` = reject writes if a business has no audit chain |
| `RBAC_MODE` | `enforce` | `log` = treat users without a membership as OWNER (migration safety net only) |
| `DELETION_GRACE_DAYS` | 30 | grace period shown for account deletion (no automatic purge exists) |
| `LOCK_TIMEOUT_MS` / `MAX_INFLIGHT_WRITES_PER_BUSINESS` | 4000 / 8 | protect the DB pool from one busy business |
Per-business settings (Settings API, owner only): `confirmThreshold` (typed amount, default ₹10,000), `staffTxnLimit` (₹5,000), `voiceApprovalMax` (₹2,000), `stepUpThreshold` (password, ₹1,00,000), `creditLimitMode` (`WARN` default / `BLOCK`).

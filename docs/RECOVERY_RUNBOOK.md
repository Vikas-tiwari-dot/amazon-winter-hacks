# Recovery and operations runbook

## 1. Owner locked out (lost password / only owner unavailable)
Support-assisted, because production has no email service. **Verify identity out of band first** (e.g. call the registered shop phone, check business details). Record the ticket number.
```
cd server
RECOVER_PASSWORD='<new temporary password, >= 12 chars>' \
  node scripts/recover-owner.js --email=owner@example.com --reason="ticket #123 verified by phone"
```
Effects: password set (they must change it at next login), OWNER membership re-activated, **all sessions revoked**, an audit record and a SecurityEvent written. It never touches financial data. Send the temporary password over a different channel than the one used to verify identity.
Prevention: keep **two or more owners** (Team page). The last active owner can never be demoted/removed (`LAST_OWNER`).

## 2. Kill switches
- **One business** (owner): Safety page → "Saari entries band karein". Blocks sales/udhaar/stock/undo/master data; reads, logins, member/security management keep working.
- **Everything** (operator): `npm run ops:kill-switch off` / `on` / `status`. If the row is ever missing, all writes are blocked (fail closed): `INSERT INTO "SystemFlag"(key,value,"updatedAt") VALUES('global_writes_enabled',true,now());`
- In-flight writes finish; queued and new writes are rejected with 503 `WRITES_DISABLED`. Pending voice actions simply expire (2 min); nothing is auto-confirmed after re-enable.
- **Undo is blocked too** while writes are off (approved policy). The restricted recovery procedure below is the only exception.

### Restricted recovery procedure (needs your explicit sign-off before it is ever used; NOT implemented as code)
If fraud must be reversed while writes are off: (1) owner confirms in writing which entries; (2) operator re-enables writes for **that business only**, (3) a manager/owner performs the undos through the normal UI (each is audited), (4) the business switch is turned off again. This keeps the audit chain intact and avoids a special "backdoor" write path.

## 3. Audit verification failed
`npm run audit:verify` (exit 1) or Safety → Jaanchein reports a reason:
- `HASH_MISMATCH` / `FIELD_MISMATCH` / `GAP` / `LINK_BROKEN`: a chained row was changed or removed after it was written. **Do not "fix" the data.** Turn the business switch off, snapshot the database, export `AuditLog` for that business, and investigate (database access logs, who held the migration/runtime credentials).
- `HEAD_MISMATCH`: rows at the end are missing, or a restore rolled the database back. Compare with your last saved checkpoint (`GET /api/security/checkpoint`, store it off-database regularly).
- `UNKNOWN_KEY`: the HMAC key that signed a row is not in `AUDIT_HMAC_KEYS`. Restore the old key; never delete retired audit keys.
- `LEGACY_DIGEST_MISMATCH`: a pre-chain row was edited after the genesis snapshot.
Limit: the chain is tamper-**evident**. Someone who holds both database write access and the audit key can forge it, and tail truncation plus a rewritten head is only caught if you keep external checkpoints.

## 4. Restore from backup
After restoring a database, compare each business's head with your last external checkpoint: a lower `seq` means entries were lost. Any `PENDING` actions in the backup are harmless (they expire). Idempotency keys older than the backup may be reused by clients; the unique (business, user, key) rows are restored with the data. Run `npm run audit:verify` before re-enabling writes.

## 5. Key loss or compromise
- `APPROVAL_HMAC_*` lost/rotated: pending actions signed with the old key fail with `APPROVAL_STALE` (users just repeat the command). Keep the old key in `APPROVAL_HMAC_KEYS` for 5 minutes after rotation.
- `AUDIT_HMAC_*` compromised: rotate (new key first, old kept), run `audit:verify`, and treat history written under the compromised key as unattested from the compromise date.
- Database credentials compromised: rotate, enable the system kill switch, run `audit:verify` for every business, review `SecurityEvent` and `AuditLog`.

## 6. Account deletion (soft delete, **legal review required**)
The app only marks the account `PENDING_DELETION`, blocks writes and shows the grace period (`DELETION_GRACE_DAYS`). **No financial record is deleted by the application.** Any purge is a manual, support-run step after the grace period. Before building or running one, confirm with counsel: statutory retention for business/tax records (e.g. GST/Income-tax books), the user's erasure rights under the DPDP Act, and whether audit rows may be anonymised. These requirements were **not** assumed here.
Cancel (owner): Safety page, password required. After cancelling, entries stay off until the owner turns them on.

## 7. Routine checks
Daily/weekly: `npm run audit:verify`; review `SecurityEvent` rows of type `APPROVAL_REJECTED`, `PERMISSION_DENIED`, `STEP_UP_FAILED`, `KILL_SWITCH`, `OWNER_RECOVERY`; watch logs for `sarathi gateway guard (shadow)`.

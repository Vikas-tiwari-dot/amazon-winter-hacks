# Compatibility and behaviour changes

## Rollout modes (so clients released before this version keep working)
| Rule | Old client behaviour | `log` (default) | `enforce` |
|---|---|---|---|
| `Idempotency-Key` header on writes | not sent | accepted, a warning is logged | 400 `IDEMPOTENCY_KEY_REQUIRED` |
| `payloadHash` on `/voice/confirm` | not sent | accepted | 400 `APPROVAL_HASH_REQUIRED` |
| `expectedPayloadHash` on a spoken "haan" | not sent | accepted | forced to a manual tap |
| Audit chain | n/a | chained if initialised, else legacy row + warning | writes refused until initialised |
The new client sends all of them. Flip to `enforce` only after old clients are gone (see DEPLOYMENT.md step 8). Verified by `server/tests/integration/compat.test.js` (needs Postgres).

## Intentional behaviour changes (every one is covered by a test)
1. **Editing a pending action creates a new one.** `PATCH /voice/pending/:id` returns the new action (new `id`, new `payloadHash`, fresh 2-minute expiry) plus `supersededId`; the old card can no longer be confirmed (409). The shipped client already replaces its card with the response.
2. **A repeated confirm returns the stored result** (200, `replay: true`) instead of 409 `ALREADY_EXECUTED`, so a double tap or flaky network is harmless. A *concurrent* duplicate waits behind the business lock and gets the same stored result.
3. **Account deletion is a soft delete.** `DELETE /account` (and `POST /account/delete-request`) returns `deleted:false, pendingDeletion:true`; writes stop immediately; nothing is hard-deleted.
4. **Roles exist.** Existing users are backfilled as OWNER, so single-owner shops see no change. Staff/viewer/accountant roles are new.
5. **Spoken "haan" is stricter**: needs recognition confidence >= 0.85, an amount within `voiceApprovalMax` (default ₹2,000), and no large-amount/step-up/duplicate flags; otherwise the card must be tapped. A typed "haan" is treated as a keyboard action (`inputMode: "text"`).
6. **Large amounts**: the threshold is re-evaluated at confirm time with the current setting; very large amounts (default ≥ ₹1,00,000) need the password.
7. **Credit limit** still only warns by default (`creditLimitMode: WARN`); `BLOCK` is opt-in per business.
8. Voice answers about profit/expenses and the dashboard hide those figures from STAFF/VIEWER.
9. The user-visible audit list hides the internal chain genesis record.

## API additions
`/api/members` (GET/POST/PATCH), `/api/security/{status,kill-switch,audit-verify,checkpoint,events}`, `/api/account/{delete-request,cancel-deletion}`; new optional request fields `payloadHash`, `stepUpPassword`, `asrConfidence`, `expectedPayloadHash`, `inputMode`; response header `Idempotent-Replay: true`; new error codes: `FORBIDDEN_ROLE`, `MEMBERSHIP_INACTIVE`, `WRITES_DISABLED`, `APPROVAL_STALE`, `APPROVAL_TAMPERED`, `APPROVAL_HASH_REQUIRED`, `IDEMPOTENCY_KEY_REQUIRED`, `IDEMPOTENCY_KEY_REUSED`, `REQUEST_IN_PROGRESS`, `EXTRA_CONFIRM_REQUIRED`, `STEP_UP_REQUIRED`, `STEP_UP_FAILED`, `VOICE_*` (tap needed), `ELEVATED_APPROVAL_REQUIRED`, `CREDIT_LIMIT_EXCEEDED`, `LAST_OWNER`, `SELF_CHANGE`, `BUSY_RETRY`, `AUDIT_NOT_INITIALIZED`, `TOO_MANY_REJECTIONS`.

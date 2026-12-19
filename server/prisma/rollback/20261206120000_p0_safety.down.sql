-- REHEARSAL / FORWARD-RECOVERY ONLY. Not run automatically. Production rollback = redeploy the previous app image;
-- the expanded schema is backward compatible and is left in place. Running this DROPS the new tables/columns and
-- any data written to them (memberships, audit chain, idempotency, security events). Take a backup first.
-- Apply 20261206120100_gateway_guards.down.sql BEFORE this file if the guards were installed.
DROP TABLE IF EXISTS "SecurityEvent";
DROP TABLE IF EXISTS "IdempotencyKey";
DROP TABLE IF EXISTS "AuditChainHead";
DROP TABLE IF EXISTS "SystemFlag";
DROP TABLE IF EXISTS "BusinessMembership";
DROP INDEX IF EXISTS "AuditLog_businessId_seq_key";
DROP INDEX IF EXISTS "PendingAction_businessId_userId_idempotencyKey_key";
ALTER TABLE "AuditLog" DROP COLUMN IF EXISTS "actorRole", DROP COLUMN IF EXISTS "canonical", DROP COLUMN IF EXISTS "chainVersion", DROP COLUMN IF EXISTS "hash", DROP COLUMN IF EXISTS "keyId", DROP COLUMN IF EXISTS "prevHash", DROP COLUMN IF EXISTS "requestId", DROP COLUMN IF EXISTS "seq";
ALTER TABLE "PendingAction" DROP COLUMN IF EXISTS "approvalEvidence", DROP COLUMN IF EXISTS "approvedAt", DROP COLUMN IF EXISTS "approvedById", DROP COLUMN IF EXISTS "cancelReason", DROP COLUMN IF EXISTS "canonicalPayload", DROP COLUMN IF EXISTS "channel", DROP COLUMN IF EXISTS "hashKeyId", DROP COLUMN IF EXISTS "payloadHash", DROP COLUMN IF EXISTS "rev", DROP COLUMN IF EXISTS "supersedesId";
ALTER TABLE "User" DROP COLUMN IF EXISTS "mustChangePassword";
ALTER TABLE "Business" DROP COLUMN IF EXISTS "deletionRequestedAt", DROP COLUMN IF EXISTS "status", DROP COLUMN IF EXISTS "writesEnabled";
DROP TYPE IF EXISTS "ApprovalChannel";
DROP TYPE IF EXISTS "BusinessStatus";
DROP TYPE IF EXISTS "MembershipStatus";
DROP TYPE IF EXISTS "Role";

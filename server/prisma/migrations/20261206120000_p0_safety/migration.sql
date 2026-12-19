-- SARATHI 2.0 P0 "expand" migration. ADDITIVE ONLY: no drops, renames, type changes or data deletion.
-- Old application code keeps working against this schema (new columns are nullable or defaulted).
-- Rollback: see prisma/rollback/20261206120000_p0_safety.down.sql (rehearsal only; production rolls back the app image).

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('OWNER', 'MANAGER', 'ACCOUNTANT', 'STAFF', 'VIEWER');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REMOVED');

-- CreateEnum
CREATE TYPE "BusinessStatus" AS ENUM ('ACTIVE', 'PENDING_DELETION');

-- CreateEnum
CREATE TYPE "ApprovalChannel" AS ENUM ('TAP', 'VOICE', 'FORM', 'AGENT', 'SYSTEM');

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "deletionRequestedAt" TIMESTAMP(3),
ADD COLUMN     "status" "BusinessStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "writesEnabled" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PendingAction" ADD COLUMN     "approvalEvidence" JSONB,
ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "canonicalPayload" TEXT,
ADD COLUMN     "channel" "ApprovalChannel",
ADD COLUMN     "hashKeyId" TEXT,
ADD COLUMN     "payloadHash" TEXT,
ADD COLUMN     "rev" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "supersedesId" TEXT;

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "actorRole" "Role",
ADD COLUMN     "canonical" TEXT,
ADD COLUMN     "chainVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "hash" TEXT,
ADD COLUMN     "keyId" TEXT,
ADD COLUMN     "prevHash" TEXT,
ADD COLUMN     "requestId" TEXT,
ADD COLUMN     "seq" BIGINT;

-- CreateTable
CREATE TABLE "BusinessMembership" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "status" "MembershipStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemFlag" (
    "key" TEXT NOT NULL,
    "value" BOOLEAN NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "SystemFlag_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "AuditChainHead" (
    "businessId" TEXT NOT NULL,
    "lastSeq" BIGINT NOT NULL,
    "lastHash" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuditChainHead_pkey" PRIMARY KEY ("businessId")
);

-- CreateTable
CREATE TABLE "IdempotencyKey" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
    "responseStatus" INTEGER,
    "responseBody" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SecurityEvent" (
    "id" TEXT NOT NULL,
    "businessId" TEXT,
    "userId" TEXT,
    "type" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'INFO',
    "details" JSONB,
    "requestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PendingAction_businessId_userId_idempotencyKey_key" ON "PendingAction"("businessId", "userId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "AuditLog_businessId_seq_key" ON "AuditLog"("businessId", "seq");

-- CreateIndex
CREATE INDEX "BusinessMembership_businessId_role_idx" ON "BusinessMembership"("businessId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessMembership_userId_businessId_key" ON "BusinessMembership"("userId", "businessId");

-- CreateIndex
CREATE INDEX "IdempotencyKey_expiresAt_idx" ON "IdempotencyKey"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "IdempotencyKey_businessId_userId_key_key" ON "IdempotencyKey"("businessId", "userId", "key");

-- CreateIndex
CREATE INDEX "SecurityEvent_businessId_createdAt_idx" ON "SecurityEvent"("businessId", "createdAt");

-- CreateIndex
CREATE INDEX "SecurityEvent_userId_type_createdAt_idx" ON "SecurityEvent"("userId", "type", "createdAt");

-- AddForeignKey
ALTER TABLE "BusinessMembership" ADD CONSTRAINT "BusinessMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessMembership" ADD CONSTRAINT "BusinessMembership_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditChainHead" ADD CONSTRAINT "AuditChainHead_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Data backfill (idempotent). Every existing user becomes ACTIVE OWNER of their own business, which preserves today's
-- behaviour (single-user shops where the user is the owner). gen_random_uuid() is built in since PostgreSQL 13.
INSERT INTO "BusinessMembership" ("id", "userId", "businessId", "role", "status", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, u."id", u."businessId", 'OWNER'::"Role", 'ACTIVE'::"MembershipStatus", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "User" u
ON CONFLICT ("userId", "businessId") DO NOTHING;

INSERT INTO "SystemFlag" ("key", "value", "updatedAt") VALUES ('global_writes_enabled', true, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

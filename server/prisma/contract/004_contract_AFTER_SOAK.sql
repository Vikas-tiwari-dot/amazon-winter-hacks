-- NOT part of prisma/migrations on purpose. Apply ONLY in a LATER release, after the new application has run in
-- production for the soak period and the previous app image can no longer be rolled back to (it uses the
-- (businessId, idempotencyKey) accessor and cascades Business deletes). When applying, ALSO change schema.prisma:
--   - remove @@unique([businessId, idempotencyKey]) from PendingAction
--   - set onDelete: Restrict on AuditLog.business and AuditChainHead.business
-- and turn this file into a normal migration folder.
DROP INDEX IF EXISTS "PendingAction_businessId_idempotencyKey_key";
ALTER TABLE "AuditLog" DROP CONSTRAINT "AuditLog_businessId_fkey";
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AuditChainHead" DROP CONSTRAINT "AuditChainHead_businessId_fkey";
ALTER TABLE "AuditChainHead" ADD CONSTRAINT "AuditChainHead_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

// Kill switches. Business-level (Business.writesEnabled, owner-controlled) and system-level (SystemFlag, operator-only).
// Fail closed: a missing row or any read error blocks the write. Must be called AFTER lockBusiness (see locks.js) so that
// "write commits before the switch commits, or observes it and is rejected" holds.
import { AppError } from '../middleware/errorHandler.js';

export const GLOBAL_FLAG = 'global_writes_enabled';

export async function assertWritesEnabled(tx, businessId) {
  let sys;
  let biz;
  try {
    sys = await tx.$queryRaw`SELECT "value" FROM "SystemFlag" WHERE "key" = ${GLOBAL_FLAG} FOR SHARE`;
    biz = await tx.$queryRaw`SELECT "writesEnabled", "status"::text AS "status" FROM "Business" WHERE "id" = ${businessId} FOR SHARE`;
  } catch (e) {
    throw new AppError(503, 'WRITES_DISABLED', 'Safety check nahi ho paya, isliye kuch save nahi kiya. Thodi der baad try karein.', { scope: 'unverifiable' });
  }
  if (!sys?.length || sys[0].value !== true) {
    throw new AppError(503, 'WRITES_DISABLED', 'System maintenance chal raha hai. Abhi kuch save nahi ho sakta. Thodi der baad try karein.', { scope: 'system' });
  }
  if (!biz?.length) throw new AppError(404, 'NOT_FOUND', 'Business nahi mila.');
  if (biz[0].status !== 'ACTIVE') {
    throw new AppError(503, 'WRITES_DISABLED', 'Ye account delete hone ke liye pending hai, isliye entries band hain.', { scope: 'business', reason: 'PENDING_DELETION' });
  }
  if (biz[0].writesEnabled !== true) {
    throw new AppError(503, 'WRITES_DISABLED', 'Aapke business ki saari entries abhi band hain (kill switch). Owner ise dobara chalu kar sakte hain.', { scope: 'business' });
  }
}

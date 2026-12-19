// Operator script (run ONCE after migration 20261206120000_p0_safety, before enforcing AUDIT_CHAIN_MODE=enforce).
// Creates the audit chain head + genesis record for every business that has none. Idempotent. Needs the AUDIT HMAC key.
// Usage: node scripts/audit-genesis.js [--business=<id>]
// Run it while the business has no in-flight writes (e.g. enable the business/system kill switch first).
import 'dotenv/config';
import { prisma } from '../src/config/prisma.js';
import { initChain } from '../src/services/auditChain.js';

const only = process.argv.find((a) => a.startsWith('--business='))?.split('=')[1];
const businesses = await prisma.business.findMany({ where: only ? { id: only } : {}, select: { id: true, name: true } });
let created = 0; let skipped = 0;
for (const b of businesses) {
  const r = await initChain(prisma, b.id);
  if (r.created) { created += 1; console.log(`chain created for ${b.id} (legacy rows committed: ${r.legacyRows})`); } else skipped += 1;
}
console.log(`done: ${created} created, ${skipped} already initialised, ${businesses.length} businesses`);
await prisma.$disconnect();

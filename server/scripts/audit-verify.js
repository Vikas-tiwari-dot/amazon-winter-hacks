// Verifies every business's audit chain. Exit code 1 if any chain fails (use in cron/CI/monitoring).
// Usage: node scripts/audit-verify.js [--business=<id>]
import 'dotenv/config';
import { prisma } from '../src/config/prisma.js';
import { verifyChain } from '../src/services/auditChain.js';

const only = process.argv.find((a) => a.startsWith('--business='))?.split('=')[1];
const businesses = await prisma.business.findMany({ where: only ? { id: only } : {}, select: { id: true } });
let bad = 0;
for (const b of businesses) {
  const r = await verifyChain(prisma, b.id);
  if (!r.ok) { bad += 1; console.error(`FAIL ${b.id}: ${r.reason}${r.firstBadSeq ? ` at seq ${r.firstBadSeq}` : ''}`); }
}
console.log(`verified ${businesses.length} chains, ${bad} failed`);
await prisma.$disconnect();
process.exit(bad ? 1 : 0);

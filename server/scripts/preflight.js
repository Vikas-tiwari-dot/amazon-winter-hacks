// READ-ONLY pre-deployment checks (writes nothing). Run against the target DB BEFORE `prisma migrate deploy`.
// Usage: node scripts/preflight.js
import 'dotenv/config';
import { prisma } from '../src/config/prisma.js';

const q = (sql) => prisma.$queryRawUnsafe(sql);
const out = [];
const multi = await q('SELECT "businessId", COUNT(*)::int AS users FROM "User" GROUP BY 1 HAVING COUNT(*) > 1');
out.push(['businesses with more than one user (backfill makes EVERY user an OWNER: review these)', multi.length, multi.slice(0, 10)]);
const tables = await q("SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name IN ('BusinessMembership','SystemFlag','AuditChainHead')");
out.push(['already-migrated tables present', tables.length, tables.map((t) => t.table_name)]);
const pending = await q("SELECT COUNT(*)::int AS n FROM \"PendingAction\" WHERE status = 'PENDING'");
out.push(['live PENDING actions (they will be rejected as stale after cutover; harmless, expire in 2 min)', pending[0].n]);
const audit = await q('SELECT COUNT(*)::int AS n FROM "AuditLog"');
out.push(['audit rows (legacy digest will commit to these)', audit[0].n]);
const ver = await q('SHOW server_version');
out.push(['PostgreSQL version (gen_random_uuid/hashtextextended need >= 13)', ver[0].server_version]);
for (const [label, value, extra] of out) console.log(`- ${label}: ${value}${extra && extra.length ? ` ${JSON.stringify(extra)}` : ''}`);
await prisma.$disconnect();

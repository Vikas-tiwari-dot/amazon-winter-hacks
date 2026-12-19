// OPERATOR-ONLY system kill switch (no tenant API can reach this). off = ALL writes for ALL businesses are rejected.
// In-flight writes finish; queued/new writes are rejected with 503 WRITES_DISABLED. Reads and logins keep working.
// Usage: node scripts/system-kill-switch.js off|on|status
import 'dotenv/config';
import { prisma } from '../src/config/prisma.js';

const cmd = process.argv[2];
if (!['on', 'off', 'status'].includes(cmd)) { console.error('usage: system-kill-switch.js on|off|status'); process.exit(2); }
if (cmd === 'status') {
  const f = await prisma.systemFlag.findUnique({ where: { key: 'global_writes_enabled' } });
  console.log(f ? `global_writes_enabled = ${f.value}` : 'global_writes_enabled row is MISSING (writes are blocked: fail closed)');
} else {
  await prisma.systemFlag.upsert({ where: { key: 'global_writes_enabled' }, create: { key: 'global_writes_enabled', value: cmd === 'on', updatedBy: 'operator' }, update: { value: cmd === 'on', updatedBy: 'operator' } });
  console.log(`global_writes_enabled = ${cmd === 'on'}`);
}
await prisma.$disconnect();

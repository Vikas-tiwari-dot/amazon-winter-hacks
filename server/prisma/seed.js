// Seed: creates a DEMO account with clearly flagged demo data (isDemo = true).
//   email: demo@sarathi.example   password: Demo@12345   (demo only - never use in production)
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { prisma } from '../src/config/prisma.js';
import { loadDemoData } from '../src/services/demo.js';
import { initChain } from '../src/services/auditChain.js';
import { ensureSystemFlags } from '../src/config/bootstrap.js';

await ensureSystemFlags();
const email = 'demo@sarathi.example';
let user = await prisma.user.findUnique({ where: { email } });
if (!user) {
  const business = await prisma.business.create({ data: { name: 'Demo Kirana Store', ownerName: 'Demo Owner', shopType: 'Kirana', onboardingDone: true } });
  user = await prisma.user.create({ data: { businessId: business.id, email, name: 'Demo Owner', passwordHash: await bcrypt.hash('Demo@12345', 12) } });
  await prisma.businessMembership.create({ data: { userId: user.id, businessId: business.id, role: 'OWNER', status: 'ACTIVE', createdById: user.id } });
  await initChain(prisma, business.id);
  console.log(`Created demo user ${email} / Demo@12345`);
}
try {
  await loadDemoData({ businessId: user.businessId, userId: user.id });
  console.log('Demo data loaded (flagged isDemo).');
} catch (e) {
  console.log(`Skipped demo data: ${e.message}`);
}
await prisma.$disconnect();

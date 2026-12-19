import { execSync } from 'node:child_process';
import 'dotenv/config';

// Create / reset the schema of the TEST database before the suite runs.
export default function setup() {
  const url =
    process.env.TEST_DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/sarathi_test?schema=public';
  if (!/test/i.test(url)) throw new Error('Refusing to reset a database whose URL does not contain "test"');
  execSync('npx prisma db push --force-reset --skip-generate --accept-data-loss', {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: url },
  });
}

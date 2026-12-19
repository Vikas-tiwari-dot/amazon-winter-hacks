// Runs before every test file: point the app at the TEST database and set required secrets.
import 'dotenv/config';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/sarathi_test?schema=public';
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-access-secret-test-access-secret-1234';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret-test-refresh-secret-123';
// Tests never call the real Groq API.
process.env.GROQ_API_KEY = '';
process.env.GROQ_MODEL = '';
// SARATHI 2.0: strictest settings for the safety layer. Idempotency/approval-hash start in 'log' so the pre-existing
// suites (which send no keys) keep passing; the new suites switch modes at runtime to prove 'enforce'.
process.env.AUDIT_CHAIN_MODE = 'enforce';
process.env.RBAC_MODE = 'enforce';
process.env.LOCK_TIMEOUT_MS = '3000';

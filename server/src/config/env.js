import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  TEST_DATABASE_URL: z.string().optional(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),

  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().optional(),

  // --- SARATHI 2.0 safety layer ---
  // HMAC keys. Either a single secret (kid "k1") or "kid:secret,kid:secret" with the CURRENT key first.
  APPROVAL_HMAC_SECRET: z.string().optional(),
  APPROVAL_HMAC_KEYS: z.string().optional(),
  AUDIT_HMAC_SECRET: z.string().optional(),
  AUDIT_HMAC_KEYS: z.string().optional(),
  ALLOW_DEV_KEYS: z.enum(['true', 'false']).default('false'), // docker-compose demo only; never in production
  // Rollout modes (compatibility with already-deployed clients): off | log | enforce
  IDEMPOTENCY_MODE: z.enum(['off', 'log', 'enforce']).default('log'),
  APPROVAL_HASH_MODE: z.enum(['off', 'log', 'enforce']).default('log'),
  AUDIT_CHAIN_MODE: z.enum(['off', 'log', 'enforce']).default('log'),
  RBAC_MODE: z.enum(['log', 'enforce']).default('enforce'),
  DELETION_GRACE_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  LOCK_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(4000),
  MAX_INFLIGHT_WRITES_PER_BUSINESS: z.coerce.number().int().min(1).max(100).default(8),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

const DEV_MARKER = /dev-only|change-me|changeme/i;
function assertKeys(name, single, multi) {
  const raw = multi || single;
  if (!raw) return;
  if (parsed.data.NODE_ENV === 'production' && parsed.data.ALLOW_DEV_KEYS !== 'true') {
    const secrets = raw.split(',').map((x) => (x.includes(':') ? x.slice(x.indexOf(':') + 1) : x).trim());
    if (secrets.some((x) => x.length < 32 || DEV_MARKER.test(x))) {
      console.error(`Invalid environment configuration: ${name} must be >= 32 random characters and not a development default.`);
      process.exit(1);
    }
  }
}
if (parsed.data.NODE_ENV === 'production' && parsed.data.ALLOW_DEV_KEYS !== 'true') {
  for (const [n, a, b] of [['APPROVAL_HMAC', parsed.data.APPROVAL_HMAC_SECRET, parsed.data.APPROVAL_HMAC_KEYS], ['AUDIT_HMAC', parsed.data.AUDIT_HMAC_SECRET, parsed.data.AUDIT_HMAC_KEYS]]) {
    if (!a && !b) { console.error(`Invalid environment configuration: ${n}_SECRET (or ${n}_KEYS) is required in production.`); process.exit(1); }
    assertKeys(n, a, b);
  }
}

export const env = {
  ...parsed.data,
  corsOrigins: parsed.data.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  isProd: parsed.data.NODE_ENV === 'production',
  isTest: parsed.data.NODE_ENV === 'test',
  groqConfigured: Boolean(parsed.data.GROQ_API_KEY && parsed.data.GROQ_MODEL),
};

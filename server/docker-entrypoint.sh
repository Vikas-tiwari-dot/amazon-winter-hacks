#!/bin/sh
# Starts the API with zero manual steps: create/upgrade tables, seed demo data, run the server.
set -e

echo "[sarathi] applying database schema..."
if [ -d prisma/migrations ] && [ -n "$(ls -A prisma/migrations 2>/dev/null)" ]; then
  ./node_modules/.bin/prisma migrate deploy
elif [ "$NODE_ENV" = "production" ] && [ "$ALLOW_DB_PUSH" != "true" ]; then
  # Production schema changes MUST come from reviewed migrations, never an unreviewed schema push.
  echo "[sarathi] FATAL: no committed prisma/migrations and ALLOW_DB_PUSH is not 'true'. Refusing to push the schema." >&2
  exit 1
else
  # Development only, fresh database: sync the schema directly.
  ./node_modules/.bin/prisma db push --skip-generate
fi

# Creates the tamper-evident audit chain for any business that has none (idempotent). Compose/dev sets this to true;
# in production run `npm run audit:genesis` once during the cutover (docs/DEPLOYMENT.md) and leave this unset.
if [ "$RUN_AUDIT_GENESIS" = "true" ]; then
  echo "[sarathi] initialising audit chains..."
  node scripts/audit-genesis.js
fi

if [ "$SEED_DEMO" = "true" ]; then
  echo "[sarathi] seeding demo account (demo@sarathi.example / Demo@12345)..."
  node prisma/seed.js || echo "[sarathi] seed skipped (already seeded or failed - continuing)"
fi

echo "[sarathi] starting API on :${PORT:-4000}"
exec node src/server.js

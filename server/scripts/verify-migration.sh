#!/usr/bin/env bash
# Rehearses the SARATHI 2.0 migrations on a SCRATCH database and proves they are additive. NEVER point this at production:
# it refuses any database whose name does not contain "scratch" or "test". Requires psql + a reachable Postgres 13+.
# Usage: SCRATCH_DATABASE_URL=postgresql://user:pw@host:5432/sarathi_scratch ./scripts/verify-migration.sh
set -euo pipefail
URL="${SCRATCH_DATABASE_URL:?set SCRATCH_DATABASE_URL}"
case "$URL" in *scratch*|*test*) ;; *) echo "refusing: database name must contain 'scratch' or 'test'"; exit 2;; esac
cd "$(dirname "$0")/.."
P() { psql "$URL" -v ON_ERROR_STOP=1 -q -At "$@"; }
echo "1) apply baseline (init) only"
P -f prisma/migrations/20261129184000_init/migration.sql
P -c "INSERT INTO \"Business\"(id,name,\"updatedAt\") VALUES ('b1','Shop',now())"
P -c "INSERT INTO \"User\"(id,\"businessId\",email,name,\"passwordHash\",\"updatedAt\") VALUES ('u1','b1','a@b.c','A','x',now())"
P -c "INSERT INTO \"AuditLog\"(id,\"businessId\",entity,\"entityId\",action) VALUES ('a1','b1','Sale','s1','CREATE')"
SNAP() { P -c "SELECT 'User',count(*),md5(string_agg(id||email,',' ORDER BY id)) FROM \"User\" UNION ALL SELECT 'Business',count(*),md5(string_agg(id||name,',' ORDER BY id)) FROM \"Business\" UNION ALL SELECT 'AuditLog',count(*),md5(string_agg(id||action,',' ORDER BY id)) FROM \"AuditLog\""; }
BEFORE="$(SNAP)"
echo "2) apply 20261206120000_p0_safety (expand)"; P -f prisma/migrations/20261206120000_p0_safety/migration.sql
AFTER="$(SNAP)"; [ "$BEFORE" = "$AFTER" ] || { echo "FAIL: existing rows changed"; exit 1; }
[ "$(P -c "SELECT count(*) FROM \"BusinessMembership\" WHERE role='OWNER' AND status='ACTIVE'")" = "1" ] || { echo "FAIL: owner backfill"; exit 1; }
[ "$(P -c "SELECT value FROM \"SystemFlag\" WHERE key='global_writes_enabled'")" = "t" ] || { echo "FAIL: system flag"; exit 1; }
echo "3) re-apply backfill statements (idempotency)"; P -c "INSERT INTO \"BusinessMembership\"(id,\"userId\",\"businessId\",role,status,\"updatedAt\") SELECT gen_random_uuid()::text,u.id,u.\"businessId\",'OWNER','ACTIVE',now() FROM \"User\" u ON CONFLICT (\"userId\",\"businessId\") DO NOTHING"
echo "4) apply 20261206120100_gateway_guards"; P -f prisma/migrations/20261206120100_gateway_guards/migration.sql
if P -c "UPDATE \"AuditLog\" SET action='x'" 2>/dev/null; then echo "FAIL: audit is mutable"; exit 1; fi
echo "5) guards roll back cleanly"; P -f prisma/rollback/20261206120100_gateway_guards.down.sql
echo "6) expand rolls back and existing data is unchanged"; P -f prisma/rollback/20261206120000_p0_safety.down.sql
[ "$BEFORE" = "$(SNAP)" ] || { echo "FAIL: data changed after rollback"; exit 1; }
echo "OK: additive, idempotent, reversible; no existing row changed"

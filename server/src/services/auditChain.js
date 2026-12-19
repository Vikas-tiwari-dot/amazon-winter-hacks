// HMAC-chained audit log (per business). TAMPER-EVIDENT, not tamper-proof, and not a digital signature:
//  - detects edits/deletes/reorders of chained rows by anyone WITHOUT the audit HMAC key
//  - does NOT detect tail truncation by someone who also rewrites AuditChainHead, nor an attacker holding app + key
//    (external signed checkpoints in a later phase close the truncation gap).
// Legacy rows (before the chain) are committed to by a genesis digest computed over their exact text from SQL.
import { canonicalize } from '../utils/canonical.js';
import { auditKeys, hmacHex, safeEqualHex } from '../utils/keyring.js';

const DOMAIN = 'sarathi.audit.v1\0';
export const GENESIS_PREV = 'GENESIS';

export const chainHash = (key, prevHash, canonical) => hmacHex(key, `${DOMAIN}${prevHash}\0${canonical}`);

export function buildRecord({ businessId, seq, userId, actorRole, entity, entityId, action, before, after, source, requestId, createdAt }) {
  return {
    businessId, seq: String(seq), userId: userId ?? null, actorRole: actorRole ?? null, entity, entityId: String(entityId),
    action, before: before ?? null, after: after ?? null, source: source ?? 'MANUAL', requestId: requestId ?? null,
    createdAt: createdAt.toISOString(),
  };
}

// Caller MUST hold the business advisory lock (lockBusiness) inside `tx`.
export async function appendChained(tx, head, rec, keys = auditKeys) {
  const seq = BigInt(head.lastSeq) + 1n;
  const createdAt = new Date();
  const record = buildRecord({ ...rec, seq, createdAt });
  const canonical = canonicalize(record, { allowNumbers: true }); // audit payloads may carry integers; money is already strings
  const hash = chainHash(keys.current, head.lastHash, canonical);
  await tx.auditLog.create({
    data: {
      businessId: rec.businessId, userId: rec.userId ?? null, entity: rec.entity, entityId: String(rec.entityId), action: rec.action,
      before: rec.before ?? undefined, after: rec.after ?? undefined, source: rec.source ?? 'MANUAL', createdAt,
      seq, prevHash: head.lastHash, hash, keyId: keys.currentKid, canonical, chainVersion: 1, actorRole: rec.actorRole ?? null, requestId: rec.requestId ?? null,
    },
  });
  await tx.auditChainHead.update({ where: { businessId: rec.businessId }, data: { lastSeq: seq, lastHash: hash, keyId: keys.currentKid } });
  return { seq, hash };
}

// Legacy digest: HMAC over the exact text of every pre-chain row, in a fixed order and byte format.
// Columns come back from SQL so jsonb is read as text (no JS number round-tripping).
export async function legacyDigest(client, businessId, keys = auditKeys, kid = keys.currentKid) {
  const rows = await client.$queryRaw`
    SELECT "id", to_char("createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "ts", "entity", "entityId", "action",
           COALESCE("userId", '') AS "userId", "source"::text AS "source", COALESCE("before"::text, '') AS "before", COALESCE("after"::text, '') AS "after"
    FROM "AuditLog" WHERE "businessId" = ${businessId} AND "seq" IS NULL ORDER BY "createdAt" ASC, "id" ASC`;
  const lines = rows.map((r) => [r.id, r.ts, r.entity, r.entityId, r.action, r.userId, r.source, r.before, r.after].join('\u001f'));
  const key = keys.byKid.get(kid);
  return { count: rows.length, maxTs: rows.length ? rows[rows.length - 1].ts : null, digest: hmacHex(key, `${DOMAIN}legacy\0${lines.join('\n')}`) };
}

// Creates the genesis record (seq 1) and the head for a business inside an existing transaction. Idempotent.
export async function initChainTx(tx, businessId, keys = auditKeys) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${businessId}::text, 0))`;
  const existing = await tx.auditChainHead.findUnique({ where: { businessId } });
  if (existing) return { created: false, lastSeq: existing.lastSeq };
  const legacy = await legacyDigest(tx, businessId, keys);
  const head = { lastSeq: 0n, lastHash: GENESIS_PREV };
  await tx.auditChainHead.create({ data: { businessId, lastSeq: 0n, lastHash: GENESIS_PREV, keyId: keys.currentKid } });
  await appendChained(tx, head, {
    businessId, userId: null, actorRole: null, entity: 'AuditChain', entityId: businessId, action: 'GENESIS',
    after: { legacyRowCount: legacy.count, legacyMaxCreatedAt: legacy.maxTs, legacyDigest: legacy.digest, legacyKeyId: keys.currentKid, note: 'Rows before this record are committed to by legacyDigest but were not chained when written.' },
    source: 'SYSTEM',
  }, keys);
  return { created: true, legacyRows: legacy.count };
}

// Standalone (own transaction) variant used by scripts/audit-genesis.js. Run with writes frozen for that business.
export const initChain = (prisma, businessId, keys = auditKeys) => prisma.$transaction((tx) => initChainTx(tx, businessId, keys), { timeout: 120_000 });

// Streams the chain and reports the first problem. `reason` in GAP | LINK_BROKEN | HASH_MISMATCH | FIELD_MISMATCH |
// HEAD_MISMATCH | LEGACY_DIGEST_MISMATCH | UNKNOWN_KEY | NOT_INITIALIZED.
export async function verifyChain(prisma, businessId, { batch = 1000, keys = auditKeys } = {}) {
  const head = await prisma.auditChainHead.findUnique({ where: { businessId } });
  if (!head) return { ok: false, checked: 0, reason: 'NOT_INITIALIZED' };
  let expectedSeq = 1n; let prev = GENESIS_PREV; let checked = 0; let cursor = 0n; let genesis = null;
  for (;;) {
    const rows = await prisma.auditLog.findMany({ where: { businessId, seq: { gt: cursor } }, orderBy: { seq: 'asc' }, take: batch });
    if (!rows.length) break;
    for (const r of rows) {
      const bad = (reason) => ({ ok: false, checked, firstBadSeq: String(r.seq), reason });
      if (r.seq !== expectedSeq) return bad('GAP');
      if (r.prevHash !== prev) return bad('LINK_BROKEN');
      const key = keys.byKid.get(r.keyId);
      if (!key) return bad('UNKNOWN_KEY');
      if (!safeEqualHex(chainHash(key, r.prevHash, r.canonical ?? ''), r.hash ?? '')) return bad('HASH_MISMATCH');
      let rec; try { rec = JSON.parse(r.canonical); } catch { return bad('FIELD_MISMATCH'); }
      if (rec.businessId !== r.businessId || rec.seq !== String(r.seq) || rec.action !== r.action || rec.entity !== r.entity || rec.entityId !== r.entityId) return bad('FIELD_MISMATCH');
      if (r.seq === 1n) genesis = { rec, keyId: r.keyId };
      prev = r.hash; expectedSeq += 1n; checked += 1; cursor = r.seq;
    }
  }
  if (BigInt(head.lastSeq) !== expectedSeq - 1n || head.lastHash !== prev) return { ok: false, checked, reason: 'HEAD_MISMATCH' };
  if (genesis?.rec.action === 'GENESIS') {
    const legacy = await legacyDigest(prisma, businessId, keys, genesis.rec.after.legacyKeyId || genesis.keyId);
    if (legacy.digest !== genesis.rec.after.legacyDigest || legacy.count !== genesis.rec.after.legacyRowCount) return { ok: false, checked, reason: 'LEGACY_DIGEST_MISMATCH' };
  }
  return { ok: true, checked, lastSeq: String(head.lastSeq), lastHash: head.lastHash };
}

export const checkpointOf = async (prisma, businessId) => {
  const h = await prisma.auditChainHead.findUnique({ where: { businessId } });
  return h ? { businessId, seq: String(h.lastSeq), hash: h.lastHash, keyId: h.keyId, at: new Date().toISOString() } : null;
};

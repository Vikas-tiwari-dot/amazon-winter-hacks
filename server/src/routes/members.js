import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { requireAuth, requirePermission, ctxOf } from '../middleware/auth.js';
import * as S from '../validators/schemas.js';
import { ok, idemKey } from '../utils/http.js';
import { listMembers, createMember, updateMember } from '../services/members.js';
import { runIdempotent } from '../gateway/idempotency.js';

const r = Router();
r.use(requireAuth);
r.get('/members', requirePermission('member.list'), async (req, res) => ok(res, await listMembers(req.auth.businessId)));
r.post('/members', requirePermission('member.manage'), validate({ body: S.members.create }), async (req, res) => {
  const ctx = ctxOf(req);
  // the password is part of the request fingerprint only as a hash (never stored or logged in clear)
  const out = await runIdempotent(ctx, { scope: 'member.create', key: idemKey(req), body: { ...req.valid.body, password: undefined }, status: 201 }, () => createMember(ctx, req.valid.body));
  if (out.replay) res.set('Idempotent-Replay', 'true');
  ok(res, out.data, 201);
});
r.patch('/members/:id', requirePermission('member.manage'), validate({ body: S.members.update }), async (req, res) =>
  ok(res, await updateMember(ctxOf(req), req.params.id, req.valid.body)));
export default r;

import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { requireAuth, requirePermission, ctxOf } from '../middleware/auth.js';
import { voiceLimiter } from '../middleware/rateLimiters.js';
import * as S from '../validators/schemas.js';
import { ok } from '../utils/http.js';
import { understand, voiceHistory, executePending, cancelPending, editPending } from '../services/voice.js';
import { pendingView } from '../services/pending.js';

const r = Router();
r.use(requireAuth, voiceLimiter);
const voiceUse = requirePermission('voice.use');

// 1) transcript -> pending action (or an answer to a question). Never writes money.
r.post('/understand', voiceUse, validate({ body: S.voice.understand }), async (req, res) => ok(res, await understand(ctxOf(req, 'VOICE'), req.valid.body)));
// 2) explicit confirmation: executes exactly once.
r.post('/confirm', voiceUse, validate({ body: S.voice.confirm }), async (req, res) => {
  const { pendingActionId, ...opts } = req.valid.body;
  ok(res, await executePending(ctxOf(req, 'VOICE'), pendingActionId, { ...opts, channel: 'TAP' })); // an HTTP confirm is a tap on the card
});
r.post('/cancel', voiceUse, validate({ body: S.voice.cancel }), async (req, res) => ok(res, await cancelPending(ctxOf(req, 'VOICE'), req.valid.body.pendingActionId)));
r.patch('/pending/:id', voiceUse, validate({ body: S.voice.edit }), async (req, res) => { const upd = await editPending(ctxOf(req, 'VOICE'), req.params.id, req.valid.body); ok(res, { ...pendingView(upd), supersededId: req.params.id }); });
r.get('/history', voiceUse, validate({ query: S.voice.history }), async (req, res) => ok(res, await voiceHistory(req.auth.businessId, req.valid.query)));
export default r;

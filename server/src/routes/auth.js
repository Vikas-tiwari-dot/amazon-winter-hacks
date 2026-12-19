import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimiters.js';
import * as S from '../validators/schemas.js';
import * as auth from '../services/auth.js';
import { ok } from '../utils/http.js';

const r = Router();
r.use(authLimiter);
r.post('/register', validate({ body: S.auth.register }), async (req, res) => ok(res, await auth.register(req.valid.body), 201));
r.post('/login', validate({ body: S.auth.login }), async (req, res) => ok(res, await auth.login(req.valid.body)));
r.post('/refresh', validate({ body: S.auth.refresh }), async (req, res) => ok(res, await auth.refresh(req.valid.body.refreshToken)));
r.post('/logout', validate({ body: S.auth.logout }), async (req, res) => { await auth.logout(req.valid.body.refreshToken); ok(res, { loggedOut: true }); });
r.get('/me', requireAuth, requirePermission('self.account'), async (req, res) => ok(res, await auth.me(req.auth.userId)));
r.post('/forgot-password', validate({ body: S.auth.forgot }), async (req, res) => ok(res, await auth.forgotPassword(req.valid.body.email)));
r.post('/reset-password', validate({ body: S.auth.reset }), async (req, res) => ok(res, await auth.resetPassword(req.valid.body.token, req.valid.body.password)));
r.post('/change-password', requireAuth, requirePermission('self.account'), validate({ body: S.auth.change }), async (req, res) => ok(res, await auth.changePassword(req.auth.userId, req.valid.body.currentPassword, req.valid.body.newPassword)));
export default r;

import express, { Router } from 'express';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { validate } from '../middleware/validate.js';
import { requireAuth, requirePermission, ctxOf } from '../middleware/auth.js';
import { aiLimiter, heavyLimiter } from '../middleware/rateLimiters.js';
import * as S from '../validators/schemas.js';
import { ok } from '../utils/http.js';
import { AppError, notFound, badRequest } from '../middleware/errorHandler.js';
import { IntegrationError } from '../integrations/errors.js';
import { getConfig, getCapabilities, getStt, getTts, describeIntegrations } from '../integrations/registry.js';
import { testService } from '../integrations/health.js';
import { checkAiBudget, recordInteraction } from '../services/aiUsage.js';
import { ask } from '../services/advisor/index.js';
import { SUGGESTIONS } from '../services/advisor/core.js';
import { getSettings } from '../services/settings.js';
import { PERMISSIONS, can } from '../gateway/permissions.js';
import { runChecksForBusiness } from '../services/alerts.js';
import { enqueueTick } from '../services/jobs.js';
import { istStartOfDay } from '../utils/time.js';

const r = Router();
r.use(requireAuth);

// ---- error mapping: users see a plain message and a code; AWS details never leave the server ----
const HTTP = { bad_request: 400, empty: 422, throttled: 503, timeout: 504, auth: 502, network: 502, service: 502, unconfigured: 503, sdk_missing: 503 };
const USER_MSG = {
  stt: 'Awaaz samajhne wali service abhi available nahi hai. Browser ki voice ya typing use karein.',
  tts: 'Bolne wali service abhi available nahi hai. Text padh lein.',
  llm: 'AI service abhi available nahi hai.', queue: 'Job queue abhi available nahi hai.',
};
export function toAppError(e) {
  if (!(e instanceof IntegrationError)) return e;
  const msg = e.kind === 'empty' ? 'Koi awaaz nahi suni gayi. Dobara bolein.' : e.kind === 'bad_request' ? e.message : USER_MSG[e.service];
  return new AppError(HTTP[e.kind] || 502, `${e.service.toUpperCase()}_${e.kind.toUpperCase()}`, msg, { retryable: Boolean(e.retryable) });
}

// ---------------- integrations ----------------
r.get('/integrations/capabilities', requirePermission('settings.read'), (req, res) => ok(res, { ...getCapabilities(), mode: getConfig().mode }));
r.get('/integrations/status', requirePermission('integration.read'), async (req, res) => {
  const used = await prisma.agentInteraction.count({ where: { businessId: req.auth.businessId, createdAt: { gte: istStartOfDay() } } });
  const c = getConfig();
  ok(res, { mode: c.mode, region: c.region || null, issues: c.issues, services: describeIntegrations(), budget: { usedToday: used, dailyLimit: c.aiDailyCallLimit }, note: 'MOCK = nothing is sent to AWS. VERIFIED = a real call succeeded (use the Test button).' });
});
r.post('/integrations/test/:service', requirePermission('integration.manage'), heavyLimiter, async (req, res) => {
  if (!['stt', 'llm', 'tts', 'queue'].includes(req.params.service)) throw notFound('Unknown service.');
  ok(res, await testService(req.params.service));
});

// ---------------- speech to text ----------------
// Body: raw 16-bit mono PCM (<= 30 s). ?stream=1 returns server-sent events: {partial} ... {final} | {error}.
r.post('/voice/transcribe', requirePermission('voice.use'), aiLimiter, express.raw({ type: () => true, limit: '1mb' }), validate({ query: S.ai.transcribeQuery }), async (req, res) => {
  const ctx = ctxOf(req, 'VOICE');
  const cfg = getConfig();
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('Audio body is empty.', 'NO_AUDIO');
  await checkAiBudget(ctx);
  const { lang = cfg.stt.defaultLanguage, rate = 16000, stream } = req.valid.query;
  const stt = getStt();
  const mockTranscript = stt.isMock && !env.isProd ? req.get('x-mock-transcript') : undefined; // dev/test only
  const started = Date.now();
  const finish = (out) => ({ text: out.text, confidence: out.confidence, lowConfidence: typeof out.confidence !== 'number' || out.confidence < cfg.stt.minConfidence, provider: out.provider, isMock: out.isMock, language: lang });
  let sse = false;
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  try {
    if (stream === '1') { sse = true; res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' }); res.flushHeaders?.(); }
    const out = await stt.transcribe({ pcm: req.body, sampleRate: rate, language: lang, mockTranscript, onPartial: sse ? (t) => send('partial', { text: t }) : undefined });
    recordInteraction(ctx, { kind: 'STT', provider: out.provider, latencyMs: Date.now() - started });
    if (sse) { send('final', finish(out)); return res.end(); }
    return ok(res, finish(out));
  } catch (e) {
    recordInteraction(ctx, { kind: 'STT', provider: stt.provider, ok: false, errorKind: e.kind || 'error', latencyMs: Date.now() - started });
    const ae = toAppError(e);
    if (sse) { send('error', { code: ae.code, message: ae.message }); return res.end(); }
    throw ae;
  }
});

// ---------------- text to speech ----------------
r.post('/voice/speak', requirePermission('voice.use'), aiLimiter, validate({ body: S.ai.speak }), async (req, res) => {
  const ctx = ctxOf(req, 'VOICE');
  const tts = getTts();
  if (tts.isMock) throw new AppError(503, 'TTS_NOT_CONFIGURED', 'Server voice is not enabled (mock). The browser voice is used.', { mock: true });
  await checkAiBudget(ctx);
  const started = Date.now();
  try {
    const out = await tts.synthesize(req.valid.body);
    recordInteraction(ctx, { kind: 'TTS', provider: out.provider, model: `${out.voice}/${out.engine}`, latencyMs: Date.now() - started });
    res.status(200).set({ 'Content-Type': out.contentType, 'Cache-Control': 'private, max-age=60', 'X-Sarathi-Voice': out.voice }).send(out.audio);
  } catch (e) {
    recordInteraction(ctx, { kind: 'TTS', provider: tts.provider, ok: false, errorKind: e.kind || 'error', latencyMs: Date.now() - started });
    throw toAppError(e);
  }
});

// ---------------- advisor (read-only) ----------------
r.get('/advisor/suggestions', requirePermission('advisor.ask'), async (req, res) => {
  const s = await getSettings(req.auth.businessId);
  ok(res, { language: s.language, questions: SUGGESTIONS[s.language] || SUGGESTIONS.hinglish });
});
r.post('/advisor/ask', requirePermission('advisor.ask'), aiLimiter, validate({ body: S.ai.ask }), async (req, res) => {
  const ctx = ctxOf(req, 'MANUAL');
  const language = req.valid.body.language || (await getSettings(ctx.businessId)).language;
  try { ok(res, await ask(ctx, { question: req.valid.body.question, language })); } catch (e) { throw toAppError(e); }
});

// ---------------- notifications ----------------
const allowedPerms = (role) => Object.keys(PERMISSIONS).filter((c) => can(role, c));
const visible = (role) => ({ OR: [{ permission: null }, { permission: { in: allowedPerms(role) } }] });
const view = (n) => ({ id: n.id, type: n.type, severity: n.severity, title: n.title, body: n.body, data: n.data, createdAt: n.createdAt, read: Boolean(n.readAt) });

r.get('/notifications', requirePermission('notification.read'), validate({ query: S.ai.notifications }), async (req, res) => {
  const { unread, limit } = req.valid.query;
  const rows = await prisma.notification.findMany({ where: { businessId: req.auth.businessId, ...visible(req.auth.role), ...(unread === 'true' ? { readAt: null } : {}) }, orderBy: { createdAt: 'desc' }, take: limit });
  ok(res, rows.map(view));
});
r.get('/notifications/unread-count', requirePermission('notification.read'), async (req, res) =>
  ok(res, { count: await prisma.notification.count({ where: { businessId: req.auth.businessId, readAt: null, ...visible(req.auth.role) } }) }));
r.post('/notifications/read-all', requirePermission('notification.read'), async (req, res) => {
  const r2 = await prisma.notification.updateMany({ where: { businessId: req.auth.businessId, readAt: null, ...visible(req.auth.role) }, data: { readAt: new Date() } });
  ok(res, { updated: r2.count });
});
r.post('/notifications/:id/read', requirePermission('notification.read'), async (req, res) => {
  const r2 = await prisma.notification.updateMany({ where: { id: req.params.id, businessId: req.auth.businessId, ...visible(req.auth.role) }, data: { readAt: new Date() } });
  if (!r2.count) throw notFound('Notification nahi mili.');
  ok(res, { read: true });
});
// Owner/manager can run the checks now (demo and troubleshooting). Duplicates are impossible (DB unique dedupe key).
r.post('/notifications/run-checks', requirePermission('notification.manage'), heavyLimiter, validate({ body: S.ai.runChecks }), async (req, res) => {
  const { force = true, async: viaQueue = false } = req.valid.body;
  if (viaQueue) return ok(res, await enqueueTick());
  ok(res, await runChecksForBusiness(req.auth.businessId, { force }));
});

export default r;

import { Router } from 'express';
import { prisma } from '../config/prisma.js';
import { validate } from '../middleware/validate.js';
import { requireAuth, requirePermission, requireAnyPermission, assertPermission } from '../middleware/auth.js';
import { redactDashboard } from '../services/redact.js';
import * as S from '../validators/schemas.js';
import { ok } from '../utils/http.js';
import { dashboardSummary, buildReport, resolveRange } from '../services/queries.js';
import { reportCsv, reportPdf } from '../services/exports.js';
import { getSettings } from '../services/settings.js';
import { msg, periodLabel, inr } from '../services/messages.js';
import { istStartOfDay, istStartOfWeek, addDays, parseIstYmd, istYmd, istStartOfNextMonth } from '../utils/time.js';

const r = Router();
r.use(requireAuth);

async function withSpeech(businessId, report, label, lang) {
  const language = lang || (await getSettings(businessId)).language;
  const t = report.totals;
  return { ...report, speech: msg(language, 'summary', { period: label[language] ?? label.hinglish, sales: inr(t.sales), exp: inr(t.expenses), profit: inr(t.estimatedProfit), dues: '', low: '' }) };
}
const lbl = (key) => ({ hinglish: periodLabel('hinglish', key), en: periodLabel('en', key), hi: periodLabel('hi', key) });

r.get('/dashboard/summary', requirePermission('dashboard.read'), validate({ query: S.dashboard }), async (req, res) => {
  const lang = req.valid.query.lang || (await getSettings(req.auth.businessId)).language;
  ok(res, redactDashboard(req.auth.role, await dashboardSummary(req.auth.businessId, { days: req.valid.query.days, lang }), lang));
});

r.get('/reports/daily', requirePermission('report.read'), validate({ query: S.reports.daily }), async (req, res) => {
  const { date, lang } = req.valid.query;
  const range = resolveRange({ date });
  ok(res, await withSpeech(req.auth.businessId, await buildReport(req.auth.businessId, range.from, range.to), lbl(range.key), lang));
});
r.get('/reports/weekly', requirePermission('report.read'), validate({ query: S.reports.daily }), async (req, res) => {
  const { date, lang } = req.valid.query;
  const base = date ? parseIstYmd(date) : new Date();
  const from = istStartOfWeek(base);
  ok(res, await withSpeech(req.auth.businessId, await buildReport(req.auth.businessId, from, addDays(from, 7)), lbl('this_week'), lang));
});
r.get('/reports/monthly', requirePermission('report.read'), validate({ query: S.reports.monthly }), async (req, res) => {
  const { month, lang } = req.valid.query;
  const from = month ? parseIstYmd(`${month}-01`) : parseIstYmd(`${istYmd().slice(0, 7)}-01`);
  ok(res, await withSpeech(req.auth.businessId, await buildReport(req.auth.businessId, from, istStartOfNextMonth(from)), lbl('this_month'), lang));
});
// custom date range (date-range picker)
r.get('/reports/range', requirePermission('report.read'), validate({ query: S.reports.range }), async (req, res) => {
  const { from, to, lang } = req.valid.query;
  const f = parseIstYmd(from);
  const t = addDays(parseIstYmd(to), 1);
  if (t <= f) return res.status(400).json({ success: false, data: null, error: { code: 'VALIDATION_ERROR', message: 'to date, from date se pehle nahi ho sakti' } });
  if ((t - f) / 86_400_000 > 366) return res.status(400).json({ success: false, data: null, error: { code: 'RANGE_TOO_LARGE', message: 'Maximum 1 saal ka range' } });
  ok(res, await withSpeech(req.auth.businessId, await buildReport(req.auth.businessId, f, t), { hinglish: 'Is period me', en: 'In this period', hi: 'इस अवधि में' }, lang));
});
r.get('/reports/export', requireAnyPermission(['export.csv', 'export.pdf']), validate({ query: S.reports.export }), async (req, res) => {
  const { from, to, format } = req.valid.query;
  assertPermission(req, format === 'pdf' ? 'export.pdf' : 'export.csv');
  const end = to ? addDays(parseIstYmd(to), 1) : addDays(istStartOfDay(), 1);
  const start = from ? parseIstYmd(from) : addDays(end, -30);
  const report = await buildReport(req.auth.businessId, start, end);
  if (format === 'pdf') {
    const shop = (await prisma.business.findUnique({ where: { id: req.auth.businessId } })).name;
    return reportPdf(res, report, shop);
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="sarathi-report.csv"');
  res.send(reportCsv(report));
});
export default r;

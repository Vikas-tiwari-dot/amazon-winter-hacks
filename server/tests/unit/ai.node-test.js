// Advisor, alerts, job auth, scheduler and "read-only" architecture tests. No database, no network, no AWS.
import './_env.js';
process.env.ADVISOR_LLM_NARRATION = 'true'; // must be set before the integration config is first read
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const core = await import('../../src/services/advisor/core.js');
const { ask } = await import('../../src/services/advisor/index.js');
const { AppError } = await import('../../src/middleware/errorHandler.js');
const rules = await import('../../src/services/alertRules.js');
const { signJob, verifyJobRequest } = await import('../../src/services/jobAuth.js');
const { startLocalScheduler, shouldRun } = await import('../../src/jobs/localScheduler.js');

// ---------------- routing ----------------
test('advisor routes the five required Hinglish questions to the right read-only tool', () => {
  const t = (q) => core.routeQuestion(q)?.tool;
  assert.equal(t('Aaj kitni sale hui?'), 'sales_summary');
  assert.equal(t('Mera sabse zyada udhaar kis customer par hai?'), 'top_udhaar');
  assert.equal(t('Is hafte kitna kharcha hua?'), 'expense_summary');
  assert.equal(t('Kaunsa product kam stock mein hai?'), 'low_stock');
  assert.equal(t('Mujhe kitna paisa recover karna hai?'), 'outstanding_total');
  assert.equal(core.routeQuestion('Is hafte kitna kharcha hua?').period, 'this_week');
});
test('advisor routes Devanagari, English and period words; unknown questions return null', () => {
  assert.equal(core.routeQuestion('आज की बिक्री कितनी हुई')?.tool, 'sales_summary');
  assert.equal(core.routeQuestion('सबसे ज़्यादा उधार किस ग्राहक पर है?')?.tool, 'top_udhaar');
  assert.equal(core.routeQuestion('इस हफ़्ते कितना खर्चा हुआ?')?.period, 'this_week');
  assert.equal(core.routeQuestion('पिछले महीने का मुनाफा')?.period, 'last_month');
  assert.equal(core.routeQuestion('how much is overdue customer payment')?.tool, 'overdue_customers');
  assert.equal(core.routeQuestion('kal ki bikri').period, 'yesterday');
  assert.equal(core.routeQuestion('pichle hafte ki sale').period, 'last_week');
  assert.equal(core.routeQuestion('aaj mausam kaisa hai'), null);
  assert.equal(core.routeQuestion(''), null);
  assert.equal(core.routeQuestion('top 3 customers udhaar').limit, 3);
});
test('LLM routing is a closed choice: only whitelisted tools, strict fields, no numbers, injections are inert', () => {
  assert.equal(core.parseLlmRoute('{"tool":"low_stock"}').tool, 'low_stock');
  assert.equal(core.parseLlmRoute('```json\n{"tool":"sales_summary","period":"last_week"}\n```').period, 'last_week');
  for (const bad of ['not json', '{"tool":"drop_table"}', '{"tool":"sales_summary","sql":"select 1"}', '{"tool":"sales_summary","period":"forever"}', '{"tool":"top_udhaar","limit":99}', '{"tool":"sales_summary","limit":"5"}', '[]', 'null', '{"tool":"sales_summary","answer":"Your sales are Rs 1,00,000"}']) {
    assert.equal(core.parseLlmRoute(bad), null, bad);
  }
});

// ---------------- formatting / grounding ----------------
test('rupees uses Indian digit grouping and exact decimals', () => {
  assert.equal(core.rupees('1234567.5'), '₹12,34,567.50');
  assert.equal(core.rupees(0), '₹0'); assert.equal(core.rupees('999'), '₹999'); assert.equal(core.rupees('100000'), '₹1,00,000'); assert.equal(core.rupees('-2500'), '-₹2,500');
  assert.equal(core.rupees('0.10'), '₹0.10');
});
test('isGrounded only accepts numbers present in the evidence', () => {
  const ev = { sales: '12000.00', salesCount: 4 };
  assert.equal(core.isGrounded('Aaj ki sale ₹12,000 rahi (4 entries).', ev), true);
  assert.equal(core.isGrounded('Aaj ki sale ₹15,000 rahi.', ev), false);
  assert.equal(core.isGrounded('Sale badhi hai', ev), true);
});
const SAMPLE = {
  sales_summary: { sales: '12000.00', salesCount: 4 },
  expense_summary: { expenses: '3500.00', expenseCount: 3, byCategory: [{ category: 'Rent', total: '3000.00' }, { category: 'Tea', total: '500.00' }] },
  business_summary: { sales: '12000.00', expenses: '3500.00', estimatedProfit: '8500.00', creditGiven: '2000.00', repayments: '700.00' },
  top_products: { items: [{ name: 'Cheeni', total: '4000.00' }] }, top_udhaar: { items: [{ name: 'Ramesh', outstanding: '1500.00' }, { name: 'Suresh', outstanding: '900.00' }] },
  outstanding_total: { total: '2400.00', customers: 2 }, overdue_customers: { items: [{ name: 'Ramesh', outstanding: '1500.00', daysOverdue: 9 }] },
  low_stock: { items: [{ name: 'Cheeni', quantity: '2', unit: 'kg' }] }, unusual_expenses: { items: [{ category: 'Tea', amount: '450.00', baseline: '100.00' }] },
};
test('every tool answer is built from the data, in all three languages, and is grounded in it', () => {
  for (const [tool, data] of Object.entries(SAMPLE)) for (const lang of ['hinglish', 'hi', 'en']) {
    const a = core.renderAnswer(tool, data, lang, 'this_week');
    assert.ok(a.length > 10 && !/undefined|NaN|\[object/.test(a), `${tool}/${lang}: ${a}`);
    assert.equal(core.isGrounded(a, data), true, `${tool}/${lang}: ${a}`);
  }
  assert.match(core.renderAnswer('top_udhaar', SAMPLE.top_udhaar, 'hinglish'), /Ramesh ₹1,500/);
  assert.match(core.renderAnswer('outstanding_total', SAMPLE.outstanding_total, 'en'), /₹2,400 from 2 customers/);
  for (const tool of ['top_udhaar', 'low_stock', 'overdue_customers', 'unusual_expenses', 'top_products']) assert.ok(core.renderAnswer(tool, { items: [] }, 'hinglish').length > 5);
  assert.ok(core.renderAnswer('outstanding_total', { total: '0', customers: 0 }, 'en').includes('Nothing'));
});

// ---------------- analytics ----------------
const NOW = new Date('2026-12-09T10:00:00Z'); // 15:30 IST on 9 Dec
const day = (n, h = 12) => new Date(Date.UTC(2026, 11, 9 - n, h)); // n days before, midday UTC
test('unusual expenses: compares today (IST) with the per-category daily baseline; ignores small, negative and unremarkable spend', () => {
  const hist = Array.from({ length: 14 }, (_, i) => ({ date: day(i + 1), amount: '100', category: 'Tea' }));
  const flagged = core.detectUnusualExpenses([...hist, { date: day(0, 5), amount: '450', category: 'Tea' }], NOW, { minAmount: 200 });
  assert.deepEqual(flagged.map((f) => [f.category, f.amount, f.baseline, f.ratio]), [['Tea', '450.00', '100.00', 4.5]]);
  assert.equal(core.detectUnusualExpenses([...hist, { date: day(0, 5), amount: '150', category: 'Tea' }], NOW, { minAmount: 100 }).length, 0);
  assert.equal(core.detectUnusualExpenses([{ date: day(0, 5), amount: '300', category: 'Misc' }], NOW, { minAmount: 500 }).length, 0, 'below the minimum');
  assert.equal(core.detectUnusualExpenses([{ date: day(0, 5), amount: '1000', category: 'Repairs' }], NOW, { minAmount: 500 })[0].ratio, null, 'new large category is flagged');
  assert.equal(core.detectUnusualExpenses([...hist, { date: day(0, 5), amount: '-450', category: 'Tea' }], NOW, { minAmount: 200 }).length, 0, 'reversals are ignored');
  // IST boundary: 18:30Z on the 8th is 00:00 IST on the 9th (today); 18:29Z is still the 8th
  const edge = core.detectUnusualExpenses([{ date: new Date('2026-12-08T18:30:00Z'), amount: '1000', category: 'A' }, { date: new Date('2026-12-08T18:29:00Z'), amount: '1000', category: 'B' }], NOW, { minAmount: 500 });
  assert.deepEqual(edge.map((e) => e.category), ['A']);
});
test('overdue customers: promised date or inactivity, zero balances excluded, largest first', () => {
  const cs = [
    { id: 'a', name: 'A', outstanding: '500', promisedDate: '2026-12-01T00:00:00Z', lastTransactionAt: '2026-12-08T00:00:00Z' },
    { id: 'b', name: 'B', outstanding: '900', promisedDate: null, lastTransactionAt: '2026-11-10T00:00:00Z' },
    { id: 'c', name: 'C', outstanding: '700', promisedDate: null, lastTransactionAt: '2026-12-05T00:00:00Z' },
    { id: 'd', name: 'D', outstanding: '0', promisedDate: '2026-11-01T00:00:00Z', lastTransactionAt: null },
    { id: 'e', name: 'E', outstanding: '300', promisedDate: '2026-12-20T00:00:00Z', lastTransactionAt: '2026-10-01T00:00:00Z' },
  ];
  const out = core.overdueCustomers(cs, NOW, 15);
  assert.deepEqual(out.map((o) => o.id), ['b', 'a']);
  assert.equal(out[1].daysOverdue, 8);
});

// ---------------- ask() orchestration with fake tools ----------------
const owner = { businessId: 'b1', userId: 'u1', role: 'OWNER' };
function harness(over = {}) {
  const calls = []; const records = [];
  const tools = Object.fromEntries(Object.keys(core.TOOLS).map((n) => [n, async (ctx, a) => { calls.push([n, ctx.businessId, a]); return { data: SAMPLE[n], evidence: { tool: n, args: a, asOf: 'x', source: 'postgres', rowCount: 1 } }; }]));
  return { calls, records, deps: { tools, llm: null, checkBudget: async () => ({}), record: (c, r) => records.push([c, r]), ...over } };
}
test('ask: answer comes from the tool result, is grounded, tenant-scoped and logged', async () => {
  const h = harness();
  const out = await ask(owner, { question: 'Aaj kitni sale hui?', language: 'hinglish' }, h.deps);
  assert.equal(out.tool, 'sales_summary'); assert.equal(out.grounded, true); assert.match(out.answer, /₹12,000/);
  assert.deepEqual(h.calls, [['sales_summary', 'b1', { period: 'today', limit: 5 }]]);
  assert.equal(out.evidence[0].source, 'postgres'); assert.deepEqual(out.evidence[0].result, SAMPLE.sales_summary);
  assert.equal(h.records.length, 1); assert.equal(h.records[0][1].kind, 'ADVISOR'); assert.equal(h.records[0][1].provider, 'rules');
});
test('ask: role permissions are enforced per tool (staff/viewer cannot see expenses or profit)', async () => {
  const matrix = [['STAFF', 'Is hafte kitna kharcha hua?', false], ['VIEWER', 'is mahine ka profit', false], ['STAFF', 'Aaj kitni sale hui?', true], ['ACCOUNTANT', 'Is hafte kitna kharcha hua?', true], ['ACCOUNTANT', 'is mahine ka profit', true], ['VIEWER', 'Kaunsa product kam stock mein hai?', true], ['STAFF', 'Kharcha ajeeb zyada hai kya', false]];
  for (const [role, q, allowed] of matrix) {
    const h = harness();
    const out = await ask({ ...owner, role }, { question: q, language: 'en' }, h.deps);
    assert.equal(out.allowed !== false, allowed, `${role}: ${q}`);
    assert.equal(h.calls.length, allowed ? 1 : 0, 'a forbidden tool must never even run');
  }
});
test('ask: unknown questions are not guessed; a model may only pick a whitelisted tool', async () => {
  const h0 = harness();
  const none = await ask(owner, { question: 'aaj mausam kaisa hai', language: 'en' }, h0.deps);
  assert.equal(none.understood, false); assert.equal(h0.calls.length, 0); assert.ok(none.suggestions.length >= 5);
  const llm = (content) => async () => ({ content, tokens: 9 });
  const seen = [];
  const good = harness({ llm: async (m) => { seen.push(m[0].content); return { content: m[0].content === core.ROUTER_SYSTEM_PROMPT ? '{"tool":"low_stock"}' : 'Only 2 kg of Cheeni is left.', tokens: 9 }; } });
  assert.equal(core.routeQuestion('mera gallaa kaisa chal raha hai'), null, 'precondition: rules cannot route this');
  const g = await ask(owner, { question: 'mera gallaa kaisa chal raha hai', language: 'hinglish' }, good.deps);
  assert.equal(g.tool, 'low_stock'); assert.equal(seen[0], core.ROUTER_SYSTEM_PROMPT, 'the model was asked to route'); assert.equal(good.calls.length, 1);
  const prompts = [];
  const ruled = harness({ llm: async (m) => { prompts.push(m[0].content); return { content: '{"tool":"top_udhaar"}', tokens: 1 }; } });
  const r = await ask(owner, { question: 'Aaj kitni sale hui?' }, ruled.deps);
  assert.equal(r.tool, 'sales_summary', 'the rules decided, not the model');
  assert.ok(prompts.every((p) => p !== core.ROUTER_SYSTEM_PROMPT), 'the model is never asked to route a question the rules understand');
  for (const bad of ['{"tool":"delete_all"}', 'sure! here is your data', '{"tool":"sales_summary","extra":1}']) {
    const h = harness({ llm: llm(bad) });
    const out = await ask(owner, { question: 'xyz abc kuch bhi', language: 'en' }, h.deps);
    assert.equal(out.understood, false, bad); assert.equal(h.calls.length, 0);
  }
  const boom = harness({ llm: async () => { throw new Error('bedrock down'); } });
  assert.equal((await ask(owner, { question: 'xyz abc kuch bhi', language: 'en' }, boom.deps)).understood, false); // degrades safely
});
test('ask: tool failures and budget exhaustion are errors, never fake answers; bad input rejected', async () => {
  const failing = harness(); failing.deps.tools.sales_summary = async () => { throw new Error('db down'); };
  await assert.rejects(ask(owner, { question: 'Aaj kitni sale hui?' }, failing.deps), /db down/);
  const broke = harness({ checkBudget: async () => { throw new AppError(429, 'AI_BUDGET_EXCEEDED', 'limit'); } });
  await assert.rejects(ask(owner, { question: 'Aaj kitni sale hui?' }, broke.deps), (e) => e.code === 'AI_BUDGET_EXCEEDED');
  assert.equal(broke.calls.length, 0);
  for (const q of ['', '   ', 'x'.repeat(301)]) await assert.rejects(ask(owner, { question: q }, harness().deps), (e) => e.code === 'BAD_QUESTION');
});
test('ask: optional LLM narration is accepted only when every number is grounded', async () => {
  const mk = (text) => harness({ llm: async () => ({ content: text, tokens: 5 }) });
  const ok = await ask(owner, { question: 'Aaj kitni sale hui?', language: 'en' }, mk('You made ₹12,000 from 4 sales today.').deps);
  assert.equal(ok.narrated, true); assert.match(ok.answer, /₹12,000 from 4/);
  const fake = await ask(owner, { question: 'Aaj kitni sale hui?', language: 'en' }, mk('Great! You made ₹15,000 today.').deps);
  assert.equal(fake.narrated, false); assert.match(fake.answer, /₹12,000/); assert.doesNotMatch(fake.answer, /15,000/);
});

// ---------------- alert rules ----------------
const SET = { alertLowStock: true, alertOverdue: true, alertDailySummary: true, alertUnusualExpense: true, dailySummaryHour: 20, language: 'hinglish' };
const at = (iso) => new Date(iso);
test('dueTypes: summaries only at the business hour (IST), weekly only on Sunday, toggles respected, force overrides', () => {
  const evening = at('2026-12-09T14:30:00Z'); // 20:00 IST Wednesday
  assert.deepEqual(rules.dueTypes(evening, SET), ['low_stock', 'overdue', 'unusual_expense', 'daily_summary']);
  assert.deepEqual(rules.dueTypes(at('2026-12-09T10:00:00Z'), SET), ['low_stock', 'overdue', 'unusual_expense']);
  assert.deepEqual(rules.dueTypes(at('2026-12-13T14:30:00Z'), SET), ['low_stock', 'overdue', 'unusual_expense', 'daily_summary', 'udhaar_reminder', 'weekly_summary']); // Sunday 20:00 IST
  assert.deepEqual(rules.dueTypes(evening, { ...SET, alertLowStock: false, alertDailySummary: false }), ['overdue', 'unusual_expense']);
  assert.equal(rules.dueTypes(at('2026-12-09T10:00:00Z'), SET, { force: true }).length, 6);
});
const DATA = {
  lowStock: [{ id: 'p1', name: 'Cheeni', quantity: '2', unit: 'kg' }], overdue: [{ id: 'c1', name: 'Ramesh', outstanding: '1500.00', daysOverdue: 9 }], unusual: [{ category: 'Tea', amount: '450.00', baseline: '100.00' }],
  today: { sales: '12000.00', expenses: '3500.00', estimatedProfit: '8500.00', salesCount: 4 }, week: { sales: '50000.00', expenses: '9000.00', estimatedProfit: '41000.00' },
  outstanding: { total: '2400.00', customers: 2 }, top: [{ name: 'Ramesh', outstanding: '1500.00' }],
};
test('alert candidates: stable dedupe keys prevent duplicates across runs; keys re-arm on the right period', () => {
  const all = ['low_stock', 'overdue', 'unusual_expense', 'daily_summary', 'udhaar_reminder', 'weekly_summary'];
  const run = (now) => rules.buildAlertCandidates({ now, language: 'hinglish', due: all, data: DATA });
  const a = run(at('2026-12-09T14:30:00Z')); const b = run(at('2026-12-09T15:30:00Z'));
  assert.deepEqual(a.map((x) => x.dedupeKey), b.map((x) => x.dedupeKey), 'same day/week => identical keys => DB skips duplicates');
  assert.equal(new Set(a.map((x) => x.dedupeKey)).size, a.length);
  const nextDay = run(at('2026-12-10T14:30:00Z')); const key = (arr, t) => arr.find((x) => x.type === t).dedupeKey;
  assert.notEqual(key(a, 'daily_summary'), key(nextDay, 'daily_summary'));
  assert.notEqual(key(a, 'unusual_expense'), key(nextDay, 'unusual_expense'));
  assert.equal(key(a, 'low_stock'), key(nextDay, 'low_stock'), 'low stock repeats weekly, not daily');
  assert.notEqual(key(a, 'low_stock'), key(run(at('2026-12-16T14:30:00Z')), 'low_stock'));
});
test('alert candidates: visibility tags protect profit data; text is built from the data in every language', () => {
  const all = ['low_stock', 'overdue', 'unusual_expense', 'daily_summary', 'udhaar_reminder', 'weekly_summary'];
  for (const language of ['hinglish', 'hi', 'en']) {
    const c = rules.buildAlertCandidates({ now: at('2026-12-13T14:30:00Z'), language, due: all, data: DATA });
    assert.equal(c.length, 6);
    for (const n of c) { assert.ok(n.title && n.body && !/undefined|NaN/.test(n.body), `${language}/${n.type}`); assert.equal(core.isGrounded(n.body, DATA), true, `${language}/${n.type}: ${n.body}`); }
    const perm = Object.fromEntries(c.map((n) => [n.type, n.permission]));
    assert.equal(perm.daily_summary, 'report.read'); assert.equal(perm.weekly_summary, 'report.read'); assert.equal(perm.unusual_expense, 'expense.read');
  }
  assert.deepEqual(rules.buildAlertCandidates({ now: NOW, language: 'en', due: ['udhaar_reminder'], data: { ...DATA, outstanding: { total: '0', customers: 0 } } }), []);
  assert.deepEqual(rules.buildAlertCandidates({ now: NOW, language: 'en', due: [], data: DATA }), []);
});

// ---------------- job authentication ----------------
test('job requests: only an HMAC over timestamp+exact body is accepted; stale, tampered and malformed are refused', () => {
  const secret = 's'.repeat(40); const body = '{"type":"tick","scheduledFor":"2026-12-09T14:00:00Z"}'; const now = 1_800_000_000_000; const ts = String(now);
  const sig = signJob(secret, ts, body);
  const v = (o = {}) => verifyJobRequest({ secret, timestamp: ts, signature: sig, rawBody: body, now, ...o });
  assert.equal(v().ok, true);
  assert.equal(v({ rawBody: body.replace('tick', 'tock') }).reason, 'BAD_SIGNATURE');
  assert.equal(v({ secret: 'x'.repeat(40) }).reason, 'BAD_SIGNATURE');
  assert.equal(v({ now: now + 6 * 60_000 }).reason, 'STALE_TIMESTAMP');
  assert.equal(v({ now: now - 6 * 60_000 }).reason, 'STALE_TIMESTAMP');
  assert.equal(v({ now: now + 4 * 60_000 }).ok, true);
  assert.equal(v({ timestamp: 'abc' }).reason, 'BAD_TIMESTAMP');
  assert.equal(v({ signature: 'short' }).reason, 'BAD_SIGNATURE');
  assert.equal(v({ signature: undefined }).reason, 'BAD_SIGNATURE');
  assert.equal(v({ secret: '' }).reason, 'NO_SECRET_CONFIGURED');
  assert.equal(v({ timestamp: String(now + 1) }).reason, 'BAD_SIGNATURE', 'the timestamp is part of what is signed');
});

// ---------------- scheduler ----------------
test('hour buckets and the local scheduler run a tick once per hour', async () => {
  assert.equal(rules.hourBucket('2026-12-09T14:59:59Z'), '2026-12-09T14'); assert.notEqual(rules.hourBucket('2026-12-09T14:59:59Z'), rules.hourBucket('2026-12-09T15:00:00Z'));
  assert.equal(shouldRun(null, NOW), true); assert.equal(shouldRun(rules.hourBucket(NOW), NOW), false);
  const runs = []; let clockNow = new Date('2026-12-09T14:05:00Z');
  const stop = startLocalScheduler({ intervalMs: 5, run: async (a) => { runs.push(a.scheduledFor); return { ok: true }; }, clock: () => clockNow });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(runs.length, 1);
  clockNow = new Date('2026-12-09T15:00:01Z'); await new Promise((r) => setTimeout(r, 40));
  assert.equal(runs.length, 2); stop(); const n = runs.length; clockNow = new Date('2026-12-09T16:00:00Z'); await new Promise((r) => setTimeout(r, 30));
  assert.equal(runs.length, n, 'stopped');
  const failing = startLocalScheduler({ intervalMs: 5, run: async () => { throw new Error('boom'); }, clock: () => new Date('2026-12-09T20:00:00Z') });
  await new Promise((r) => setTimeout(r, 20)); failing(); // a failing tick must not crash the process
});

// ---------------- architecture: the AI layer is read-only ----------------
const SRC = path.resolve(import.meta.dirname, '../../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const files = (dir) => fs.readdirSync(path.join(SRC, dir), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => path.join(dir, f));
const WRITE = /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\$executeRaw|\$queryRawUnsafe/;
test('architecture: advisor code can only READ the database and cannot reach the write path', () => {
  for (const f of ['services/advisor/core.js', 'services/advisor/index.js', 'services/advisor/tools.js']) {
    const s = read(f);
    assert.doesNotMatch(s, WRITE, `${f} contains a write call`);
    assert.doesNotMatch(s, /services\/ops\.js|services\/pending\.js|gateway\/core\.js|gateway\/idempotency\.js/, `${f} imports a write path`);
  }
});
test('architecture: AWS adapters never touch the database or the write path', () => {
  for (const f of files('integrations')) {
    const s = read(f);
    assert.doesNotMatch(s, /config\/prisma|services\/ops|services\/pending|gateway\/core/, `${f} reaches the database/write path`);
    assert.doesNotMatch(s, /process\.env\.AWS_(SECRET|ACCESS)/, `${f} reads static AWS keys directly`);
  }
});
test('architecture: AI/voice/notification routes and alert/job code never import the transaction write path', () => {
  for (const f of ['routes/ai.js', 'routes/internal.js', 'services/alerts.js', 'services/alertRules.js', 'services/jobs.js', 'services/aiUsage.js']) {
    assert.doesNotMatch(read(f), /services\/ops\.js|services\/pending\.js/, `${f} imports the transaction write path`);
  }
  // notifications are the ONLY thing the job code writes
  assert.doesNotMatch(read('services/alerts.js'), /\.(sale|expense|creditTransaction|stockMovement|customer|product)\.(create|update|delete)/);
  assert.doesNotMatch(read('services/jobs.js'), /\.(sale|expense|creditTransaction|stockMovement)\./);
});
test('secrets are never hard-coded in the integration layer or routes', () => {
  for (const f of [...files('integrations'), 'routes/ai.js', 'routes/internal.js', 'services/jobAuth.js']) {
    assert.doesNotMatch(read(f), /AKIA[0-9A-Z]{12}|aws_secret_access_key|-----BEGIN|sk-[A-Za-z0-9]{20}/i, f);
  }
});

// End-to-end check of the core flow against a running stack (`docker compose up`). Node 18+, no dependencies.
//   node scripts/smoke.mjs [baseUrl]      default: http://localhost:5173
const base = (process.argv[2] || 'http://localhost:5173').replace(/\/$/, '');
let token = '';
const call = async (method, path, body) => {
  const res = await fetch(`${base}/api${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ...json };
};
let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`); if (!ok) failed++; };

const h = await call('GET', '/health');
check('health', h.status === 200 && h.data?.status === 'ok');

const login = await call('POST', '/auth/login', { email: 'demo@sarathi.example', password: 'Demo@12345' });
check('login (seeded demo account)', login.status === 200 && login.data?.accessToken, `status ${login.status}`);
if (!login.data?.accessToken) { console.log('Cannot continue without login. Is SEED_DEMO=true?'); process.exit(1); }
token = login.data.accessToken;

const dash = await call('GET', '/dashboard/summary');
check('dashboard from the database', dash.status === 200 && dash.data?.today && dash.data.series.length === 7);

const custs = await call('GET', '/customers?pageSize=50');
const ramesh = custs.data?.items?.find((c) => c.name === 'Ramesh');
check('customers (Ramesh exists, demo outstanding 1500)', Boolean(ramesh), ramesh ? `outstanding ${ramesh.outstanding}` : '');
const before = Number(ramesh?.outstanding ?? 0);

const sid = `smoke-${Date.now()}`;
const u = await call('POST', '/voice/understand', { text: 'Ramesh ko 100 rupaye udhaar diya', sessionId: sid });
check('voice understand -> pending action (nothing saved yet)', u.data?.state === 'awaiting_confirmation' && u.data?.pending?.status === 'PENDING', u.data?.message);
const mid = Number((await call('GET', `/customers/${ramesh.id}`)).data?.outstanding);
check('balance unchanged before confirmation', mid === before, `${mid}`);

const c = await call('POST', '/voice/confirm', { pendingActionId: u.data.pending.id });
check('confirm -> executed', c.status === 200 && c.data?.pending?.status === 'EXECUTED', c.data?.message);
const after = Number((await call('GET', `/customers/${ramesh.id}`)).data?.outstanding);
check('balance increased by 100', after === before + 100, `${before} -> ${after}`);

const again = await call('POST', '/voice/confirm', { pendingActionId: u.data.pending.id });
check('second confirm is rejected (exactly once)', again.status === 409, again.error?.code);

const q = await call('POST', '/voice/understand', { text: 'Ramesh ka total udhaar kitna hai', sessionId: sid });
check('voice question answered', q.data?.state === 'answer', q.data?.message);

const undo = await call('POST', '/voice/understand', { text: 'undo', sessionId: `${sid}-u` });
const undone = await call('POST', '/voice/confirm', { pendingActionId: undo.data?.pending?.id });
const final = Number((await call('GET', `/customers/${ramesh.id}`)).data?.outstanding);
check('undo restores the balance (reversal entry)', undone.status === 200 && final === before, `${final}`);

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll core-flow checks passed');
process.exit(failed ? 1 : 0);

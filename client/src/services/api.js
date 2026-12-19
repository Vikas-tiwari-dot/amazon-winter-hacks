import axios from 'axios';

const KEY = 'sarathi.tokens';
export const tokens = {
  get: () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } },
  set: (t) => localStorage.setItem(KEY, JSON.stringify({ accessToken: t.accessToken, refreshToken: t.refreshToken })),
  clear: () => localStorage.removeItem(KEY),
};

export const api = axios.create({ baseURL: `${import.meta.env.VITE_API_URL || ''}/api`, timeout: 20000, headers: { 'Content-Type': 'application/json' } });

const MUTATING = new Set(['post', 'put', 'patch', 'delete']);
api.interceptors.request.use((cfg) => {
  const t = tokens.get();
  if (t?.accessToken) cfg.headers.Authorization = `Bearer ${t.accessToken}`;
  // One key per user action. It is created once here and kept on the config, so an automatic retry (e.g. after a token
  // refresh) re-sends the SAME key and the server can never apply the action twice.
  if (MUTATING.has(String(cfg.method).toLowerCase()) && !cfg.url.includes('/auth/') && !cfg.headers['Idempotency-Key']) {
    cfg.headers['Idempotency-Key'] = crypto.randomUUID();
  }
  return cfg;
});

let refreshing = null; // single-flight refresh so parallel 401s share one rotation
async function refreshTokens() {
  const t = tokens.get();
  if (!t?.refreshToken) throw new Error('no refresh token');
  const res = await axios.post(`${api.defaults.baseURL}/auth/refresh`, { refreshToken: t.refreshToken });
  tokens.set(res.data.data);
  return res.data.data;
}

const toError = (err) => {
  const e = err.response?.data?.error;
  const out = new Error(e?.message || (err.code === 'ECONNABORTED' ? 'Server ne jawab nahi diya. Dobara try karein.' : 'Network problem. Internet check karein.'));
  out.code = e?.code || 'NETWORK_ERROR';
  out.status = err.response?.status || 0;
  out.details = e?.details;
  out.network = !err.response;
  return out;
};

api.interceptors.response.use(
  (res) => (res.config.responseType === 'blob' ? res.data : res.data?.data),
  async (err) => {
    const cfg = err.config;
    const code = err.response?.data?.error?.code;
    if (err.response?.status === 401 && ['TOKEN_EXPIRED', 'INVALID_TOKEN', 'NO_TOKEN'].includes(code) && cfg && !cfg._retried && !cfg.url.includes('/auth/')) {
      cfg._retried = true;
      try {
        refreshing = refreshing || refreshTokens().finally(() => { refreshing = null; });
        await refreshing;
        return api(cfg);
      } catch {
        tokens.clear();
        window.dispatchEvent(new CustomEvent('sarathi:session-expired')); // AuthContext redirects to login; drafts stay in localStorage
      }
    }
    if (code === 'WRITES_DISABLED') window.dispatchEvent(new CustomEvent('sarathi:writes-disabled'));
    return Promise.reject(toError(err));
  },
);

const q = (params) => ({ params: Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== '' && v !== null)) });

export const authApi = {
  register: (b) => api.post('/auth/register', b), login: (b) => api.post('/auth/login', b), me: () => api.get('/auth/me'),
  logout: (refreshToken) => api.post('/auth/logout', { refreshToken }), forgot: (email) => api.post('/auth/forgot-password', { email }),
  reset: (b) => api.post('/auth/reset-password', b), change: (b) => api.post('/auth/change-password', b),
};
export const bizApi = {
  get: () => api.get('/business'), update: (b) => api.put('/business', b), settings: () => api.get('/settings'), saveSettings: (b) => api.put('/settings', b),
  loadDemo: () => api.post('/business/demo-data'), clearDemo: () => api.delete('/business/demo-data'), categories: () => api.get('/categories'),
  addCategory: (name) => api.post('/categories', { name }), delCategory: (id) => api.delete(`/categories/${id}`), exportAll: () => api.get('/export'),
  deleteAccount: (b) => api.post('/account/delete-request', b), cancelDeletion: (b) => api.post('/account/cancel-deletion', b), audit: (p) => api.get('/audit', q(p)),
};
export const dashApi = { summary: (days, lang) => api.get('/dashboard/summary', q({ days, lang })) };
export const custApi = {
  list: (p) => api.get('/customers', q(p)), get: (id) => api.get(`/customers/${id}`), create: (b) => api.post('/customers', b), update: (id, b) => api.put(`/customers/${id}`, b),
  remove: (id) => api.delete(`/customers/${id}`), ledger: (id) => api.get(`/customers/${id}/ledger`), reminder: (id, lang) => api.get(`/customers/${id}/reminder`, q({ lang })),
  ledgerFile: (id, format) => api.get(`/customers/${id}/ledger`, { params: { format }, responseType: 'blob' }), ledgerText: (id) => api.get(`/customers/${id}/ledger`, { params: { format: 'text' } }),
};
export const salesApi = { list: (p) => api.get('/sales', q(p)), create: (b) => api.post('/sales', b) };
export const expApi = { list: (p) => api.get('/expenses', q(p)), create: (b) => api.post('/expenses', b) };
export const creditApi = { list: (p) => api.get('/credits', q(p)), credit: (b) => api.post('/credits', b), repay: (b) => api.post('/credits/repayment', b) };
export const undoApi = (id, kind) => api.post(`/transactions/${id}/undo`, { kind, confirm: true });
export const invApi = {
  list: (p) => api.get('/products', q(p)), create: (b) => api.post('/products', b), update: (id, b) => api.put(`/products/${id}`, b), remove: (id) => api.delete(`/products/${id}`),
  move: (b) => api.post('/inventory/movement', b), movements: (id, p) => api.get(`/products/${id}/movements`, q(p)), low: () => api.get('/inventory/low-stock'),
};
export const voiceApi = {
  understand: (b) => api.post('/voice/understand', b), confirm: (b) => api.post('/voice/confirm', b), cancel: (pendingActionId) => api.post('/voice/cancel', { pendingActionId }),
  edit: (id, b) => api.patch(`/voice/pending/${id}`, b), history: (p) => api.get('/voice/history', q(p)),
};
export const reportApi = {
  daily: (p) => api.get('/reports/daily', q(p)), weekly: (p) => api.get('/reports/weekly', q(p)), monthly: (p) => api.get('/reports/monthly', q(p)),
  range: (p) => api.get('/reports/range', q(p)), file: (p) => api.get('/reports/export', { params: p, responseType: 'blob' }),
};

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

import { parseSseStream } from '../utils/sse.js';

const authHeader = () => { const t = tokens.get(); return t?.accessToken ? { Authorization: `Bearer ${t.accessToken}` } : {}; };
const errOf = async (res) => { const j = await res.json().catch(() => null); return Object.assign(new Error(j?.error?.message || `Request failed (${res.status})`), { code: j?.error?.code || `HTTP_${res.status}`, status: res.status }); };

export const voiceBinaryApi = {
  // Uploads one utterance of 16 kHz PCM; partial transcripts stream back as server-sent events.
  async transcribe(pcm, { lang = 'hi-IN', onPartial, retry = true } = {}) {
    const body = pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength);
    const res = await fetch(`${api.defaults.baseURL}/voice/transcribe?lang=${lang}&rate=16000&stream=1`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/octet-stream' }, body });
    if (res.status === 401 && retry) { await api.get('/integrations/capabilities'); return voiceBinaryApi.transcribe(pcm, { lang, onPartial, retry: false }); } // axios refreshes the token
    if (!res.ok || !res.body) throw await errOf(res);
    let final = null; let err = null;
    await parseSseStream(res.body, (event, data) => { if (event === 'partial') onPartial?.(data.text); else if (event === 'final') final = data; else if (event === 'error') err = data; });
    if (err) throw Object.assign(new Error(err.message), { code: err.code });
    if (!final) throw Object.assign(new Error('The transcription ended without a result.'), { code: 'STT_EMPTY_STREAM' });
    return final;
  },
  async speak(text, language = 'hi-IN', retry = true) {
    const res = await fetch(`${api.defaults.baseURL}/voice/speak`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ text, language }) });
    if (res.status === 401 && retry) { await api.get('/integrations/capabilities'); return voiceBinaryApi.speak(text, language, false); }
    if (!res.ok) throw await errOf(res);
    return res.blob();
  },
};
voiceApi.transcribe = voiceBinaryApi.transcribe; // eslint-disable-line no-use-before-define
voiceApi.speak = voiceBinaryApi.speak;

export const aiApi = { ask: (question, language) => api.post('/advisor/ask', { question, language }), suggestions: () => api.get('/advisor/suggestions') };
export const notifApi = {
  list: (params) => api.get('/notifications', { params }), unread: () => api.get('/notifications/unread-count'),
  read: (id) => api.post(`/notifications/${id}/read`), readAll: () => api.post('/notifications/read-all'), runChecks: (body = {}) => api.post('/notifications/run-checks', body),
};
export const integrationApi = { capabilities: () => api.get('/integrations/capabilities'), status: () => api.get('/integrations/status'), test: (service) => api.post(`/integrations/test/${service}`) };

export const teamApi = {
  list: () => api.get('/members'), create: (b) => api.post('/members', b), update: (id, b) => api.patch(`/members/${id}`, b),
};
export const securityApi = {
  status: () => api.get('/security/status'), killSwitch: (enabled) => api.post('/security/kill-switch', { enabled }),
  verify: () => api.get('/security/audit-verify'), checkpoint: () => api.get('/security/checkpoint'), events: () => api.get('/security/events'),
};

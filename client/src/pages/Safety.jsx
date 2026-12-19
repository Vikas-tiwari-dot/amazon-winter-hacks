import { useState } from 'react';
import { ShieldAlert, ShieldCheck, Power, FileSearch } from 'lucide-react';
import { securityApi, bizApi } from '../services/api.js';
import { useAsync } from '../hooks/useAsync.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Badge, Button, Card, ErrorBox, Field, Input, PageHeader, SkeletonList } from '../components/ui.jsx';
import { can } from '../utils/permissions.js';
import { fmtDateTime } from '../utils/format.js';

const REASONS = {
  OK: 'Audit trail sahi hai — kisi record mein chhedchhad nahi mili.', GAP: 'Audit trail mein record gayab hai.', LINK_BROKEN: 'Audit trail ki kadi toot gayi hai.',
  HASH_MISMATCH: 'Ek audit record badla hua mila.', FIELD_MISMATCH: 'Ek audit record badla hua mila.', HEAD_MISMATCH: 'Audit trail ka aakhri hissa kam hai.',
  LEGACY_DIGEST_MISMATCH: 'Purane records mein badlaav mila.', UNKNOWN_KEY: 'Verification key nahi mili (support se sampark karein).', NOT_INITIALIZED: 'Audit trail abhi shuru nahi hua.',
};

export default function Safety() {
  const { user, business, reload } = useAuth();
  const toast = useToast();
  const owner = can(user?.role, 'killswitch.business.toggle');
  const { data: st, error, loading, reload: reloadStatus } = useAsync(() => securityApi.status(), []);
  const { data: events } = useAsync(() => (can(user?.role, 'audit.read') ? securityApi.events() : Promise.resolve([])), []);
  const [busy, setBusy] = useState('');
  const [verify, setVerify] = useState(null);
  const [pw, setPw] = useState('');

  const run = async (key, fn, ok) => { setBusy(key); try { const r = await fn(); if (ok) toast.success(ok); return r; } catch (e) { toast.error(e.message); return null; } finally { setBusy(''); } };
  const toggle = async (enabled) => { if (await run('ks', () => securityApi.killSwitch(enabled), enabled ? 'Entries dobara chalu.' : 'Saari entries band kar di gayi.')) { reloadStatus(); reload(); } };
  const cancelDeletion = async () => { if (await run('cd', () => bizApi.cancelDeletion({ password: pw }), 'Deletion cancel ho gaya.')) { setPw(''); reloadStatus(); reload(); } };

  return (
    <div>
      <PageHeader title="Safety / Suraksha" subtitle="Entries band karna, audit check, aur security events." />
      {loading && <SkeletonList n={3} />}
      {error && <ErrorBox error={error} onRetry={reloadStatus} />}
      {st && (
        <>
          <Card className="mb-4" data-testid="kill-switch-card">
            <div className="flex flex-wrap items-center gap-3">
              <Power className={st.writesEnabled ? 'text-green-600' : 'text-red-600'} aria-hidden="true" />
              <div className="flex-1 min-w-52">
                <p className="font-bold text-ink-900">Entries: {st.writesEnabled && st.systemWritesEnabled && st.status === 'ACTIVE' ? 'Chalu' : 'Band'}</p>
                <p className="text-xs text-slate-500">Band hone par koi sale/udhaar/stock/undo save nahi hota. Dekhna (reports) chalu rehta hai.{!st.systemWritesEnabled && ' (System maintenance chal raha hai.)'}</p>
              </div>
              {owner && (st.writesEnabled
                ? <Button variant="danger" loading={busy === 'ks'} onClick={() => toggle(false)}>Saari entries band karein</Button>
                : <Button loading={busy === 'ks'} disabled={st.status !== 'ACTIVE'} onClick={() => toggle(true)}>Entries dobara chalu karein</Button>)}
            </div>
          </Card>

          {st.status === 'PENDING_DELETION' && (
            <Card className="mb-4 !border-2 !border-red-400" role="alert">
              <p className="font-bold text-red-800 flex items-center gap-2"><ShieldAlert size={18} aria-hidden="true" />Account delete ke liye mark hai ({fmtDateTime(st.deletionRequestedAt)})</p>
              <p className="text-sm text-red-700 mb-2">Grace period {st.deletionGraceDays} din. Is dauran koi data delete nahi hua; cancel karne ke liye password daalein.</p>
              {owner && <div className="flex flex-wrap gap-2 items-end"><Field label="Password">{(id) => <Input id={id} type="password" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field><Button loading={busy === 'cd'} disabled={!pw} onClick={cancelDeletion}>Deletion cancel karein</Button></div>}
            </Card>
          )}

          {owner && (
            <Card className="mb-4">
              <div className="flex flex-wrap items-center gap-3">
                <FileSearch aria-hidden="true" className="text-brand-600" />
                <div className="flex-1 min-w-52"><p className="font-bold text-ink-900">Audit check</p><p className="text-xs text-slate-500">Har record ki zanjeer jaanchta hai. {st.auditChain.initialised ? `Ab tak ${st.auditChain.lastSeq} records.` : 'Audit trail abhi shuru nahi hua.'}</p></div>
                <Button variant="secondary" loading={busy === 'v'} onClick={async () => setVerify(await run('v', securityApi.verify))}>Jaanchein</Button>
              </div>
              {verify && (
                <p role="status" data-testid="verify-result" className={`mt-3 text-sm font-semibold ${verify.ok ? 'text-green-700' : 'text-red-700'}`}>
                  {verify.ok ? <ShieldCheck size={16} className="inline mr-1" aria-hidden="true" /> : <ShieldAlert size={16} className="inline mr-1" aria-hidden="true" />}
                  {REASONS[verify.ok ? 'OK' : verify.reason] || verify.reason}{verify.firstBadSeq ? ` (record #${verify.firstBadSeq})` : ''}
                </p>
              )}
              <p className="text-xs text-slate-500 mt-2">Ye tamper-evident hai (chhedchhad pakadta hai), digital signature nahi.</p>
            </Card>
          )}

          {!!events?.length && (
            <Card>
              <h2 className="font-bold text-ink-900 mb-2">Haal ki security events</h2>
              <ul className="divide-y divide-white/60">
                {events.slice(0, 15).map((e) => <li key={e.id} className="py-2 flex items-center gap-2 text-sm"><Badge tone={e.severity === 'WARN' ? 'amber' : 'slate'}>{e.type}</Badge><span className="text-slate-500 ml-auto">{fmtDateTime(e.createdAt)}</span></li>)}
              </ul>
            </Card>
          )}
        </>
      )}
      <p className="text-xs text-slate-500 mt-3">{business?.name}</p>
    </div>
  );
}

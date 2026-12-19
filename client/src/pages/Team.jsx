import { useState } from 'react';
import { UserPlus, ShieldCheck } from 'lucide-react';
import { teamApi } from '../services/api.js';
import { useAsync } from '../hooks/useAsync.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, Modal, PageHeader, Select, SkeletonList } from '../components/ui.jsx';
import { can, ROLE_LABEL } from '../utils/permissions.js';

const ROLES = ['MANAGER', 'ACCOUNTANT', 'STAFF', 'VIEWER', 'OWNER'];
const blank = { name: '', email: '', role: 'STAFF', password: '' };

export default function Team() {
  const { user } = useAuth();
  const toast = useToast();
  const { data, error, loading, reload } = useAsync(() => teamApi.list(), []);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState('');
  const manage = can(user?.role, 'member.manage');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  const act = async (key, fn, ok) => { setBusy(key); try { await fn(); toast.success(ok); reload(); return true; } catch (e) { toast.error(e.message); return false; } finally { setBusy(''); } };
  const create = async () => { if (await act('create', () => teamApi.create(f), 'Member add ho gaya. Unhe temporary password dein; pehle login par badalna hoga.')) { setOpen(false); setF(blank); } };

  return (
    <div>
      <PageHeader title="Team / Staff" subtitle="Kaun kya kar sakta hai: role ke hisaab se. Server har request par role check karta hai."
        actions={manage && <Button onClick={() => setOpen(true)}><UserPlus size={16} aria-hidden="true" />Member jodein</Button>} />
      {loading && <SkeletonList />}
      {error && <ErrorBox error={error} onRetry={reload} />}
      {data && !data.length && <EmptyState icon={ShieldCheck} title="Koi member nahi" />}
      <div className="space-y-2">
        {data?.map((m) => {
          const self = m.userId === user?.id;
          return (
            <Card key={m.id} className="flex flex-wrap items-center gap-3" data-testid={`member-${m.user?.email}`}>
              <div className="flex-1 min-w-48">
                <p className="font-semibold text-ink-900">{m.user?.name} {self && <Badge tone="blue">Aap</Badge>}</p>
                <p className="text-xs text-slate-500">{m.user?.email}{m.user?.mustChangePassword ? ' · password badalna baaki' : ''}</p>
              </div>
              <Badge tone={m.status === 'ACTIVE' ? 'green' : 'amber'}>{m.status}</Badge>
              {manage && !self ? (
                <>
                  <Select aria-label={`Role of ${m.user?.name}`} value={m.role} disabled={busy === m.id} onChange={(e) => act(m.id, () => teamApi.update(m.id, { role: e.target.value }), 'Role badal gaya. Unke sessions band ho gaye.')}>
                    {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </Select>
                  {m.status === 'ACTIVE'
                    ? <Button size="sm" variant="secondary" loading={busy === m.id} onClick={() => act(m.id, () => teamApi.update(m.id, { status: 'SUSPENDED' }), 'Suspend ho gaya.')}>Suspend</Button>
                    : <Button size="sm" variant="secondary" loading={busy === m.id} onClick={() => act(m.id, () => teamApi.update(m.id, { status: 'ACTIVE' }), 'Dobara active ho gaya.')}>Active karein</Button>}
                  {m.status !== 'REMOVED' && <Button size="sm" variant="danger" loading={busy === m.id} onClick={() => act(m.id, () => teamApi.update(m.id, { status: 'REMOVED' }), 'Hata diya gaya.')}>Hatayein</Button>}
                </>
              ) : <Badge>{ROLE_LABEL[m.role]}</Badge>}
            </Card>
          );
        })}
      </div>
      <p className="text-xs text-slate-500 mt-3">Kam se kam do owner rakhne ki salaah hai, taaki ek ka password kho jaye to bhi business band na ho.</p>
      <Modal open={open} onClose={() => setOpen(false)} title="Naya member"
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={busy === 'create'} disabled={!f.name || !f.email || f.password.length < 8} onClick={create}>Add karein</Button></>}>
        <Field label="Naam">{(id) => <Input id={id} value={f.name} onChange={set('name')} />}</Field>
        <Field label="Email">{(id) => <Input id={id} type="email" value={f.email} onChange={set('email')} />}</Field>
        <Field label="Role">{(id) => <Select id={id} value={f.role} onChange={set('role')}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select>}</Field>
        <Field label="Temporary password (kam se kam 8)" hint="Member ko pehle login par ise badalna hoga.">{(id) => <Input id={id} type="password" autoComplete="new-password" value={f.password} onChange={set('password')} />}</Field>
      </Modal>
    </div>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Plus, Search, Users, Pencil, Archive, Trash2 } from 'lucide-react';
import { custApi } from '../services/api.js';
import { useAsync, useDebounced } from '../hooks/useAsync.js';
import { useToast } from '../context/ToastContext.jsx';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorBox, Field, Input, Modal, PageHeader, Pager, Select, SkeletonList, Textarea, DemoBadge } from '../components/ui.jsx';
import { inr, fmtDate, istYmd, ymdToIso } from '../utils/format.js';

export function CustomerForm({ open, customer, onClose, onSaved }) {
  const toast = useToast();
  const blank = { name: '', phone: '', notes: '', creditLimit: '', promisedDate: '' };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [prev, setPrev] = useState(null);
  if (open && prev !== (customer?.id ?? 'new')) { setPrev(customer?.id ?? 'new'); setF(customer ? { name: customer.name, phone: customer.phone || '', notes: customer.notes || '', creditLimit: customer.creditLimit ?? '', promisedDate: customer.promisedDate ? istYmd(customer.promisedDate) : '' } : blank); setErr(''); }
  if (!open && prev !== null) setPrev(null);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async () => {
    setBusy(true); setErr('');
    const body = { name: f.name, phone: f.phone || (customer ? null : undefined), notes: f.notes || (customer ? null : undefined), creditLimit: f.creditLimit === '' ? (customer ? null : undefined) : Number(f.creditLimit), promisedDate: f.promisedDate ? ymdToIso(f.promisedDate) : (customer ? null : undefined) };
    try { const r = customer ? await custApi.update(customer.id, body) : await custApi.create(body); toast.success('Customer save ho gaya.'); onSaved?.(r); onClose(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={customer ? 'Customer badlein' : 'Naya customer'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!f.name.trim()} onClick={submit}>Save</Button></>}>
      <Field label="Naam">{(id) => <Input id={id} value={f.name} onChange={set('name')} autoFocus />}</Field>
      <Field label="Phone (zaroori nahi)" hint="10 digit Indian mobile number">{(id) => <Input id={id} inputMode="tel" value={f.phone} onChange={set('phone')} />}</Field>
      <Field label="Credit limit ₹ (zaroori nahi)" hint="Limit paar hone par chetavni milegi">{(id) => <Input id={id} inputMode="decimal" value={f.creditLimit} onChange={set('creditLimit')} />}</Field>
      <Field label="Paise dene ka vaada (zaroori nahi)">{(id) => <Input id={id} type="date" value={f.promisedDate} onChange={set('promisedDate')} />}</Field>
      <Field label="Notes">{(id) => <Textarea id={id} value={f.notes} onChange={set('notes')} />}</Field>
      {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
    </Modal>
  );
}

export default function Customers() {
  const { t } = useTranslation();
  const toast = useToast();
  const [q, setQ] = useState({ search: '', sort: 'name', filter: '', archived: 'false', page: 1 });
  const search = useDebounced(q.search);
  const { data, error, loading, reload } = useAsync(() => custApi.list({ ...q, search, pageSize: 25 }), [search, q.sort, q.filter, q.archived, q.page]);
  const [form, setForm] = useState({ open: false, customer: null });
  const [del, setDel] = useState(null);
  const set = (k) => (e) => setQ((x) => ({ ...x, [k]: e.target.value, page: 1 }));
  const archive = async (c) => { try { await custApi.update(c.id, { archived: !c.archived }); toast.success(c.archived ? 'Wapas active kiya.' : 'Archive ho gaya.'); reload(); } catch (e) { toast.error(e.message); } };
  const remove = async () => { try { await custApi.remove(del.id); toast.success('Delete ho gaya.'); reload(); } catch (e) { toast.error(e.code === 'HAS_HISTORY' ? `${e.message}` : e.message); } setDel(null); };
  return (
    <div>
      <PageHeader title={t('nav.customers')} actions={<Button size="lg" onClick={() => setForm({ open: true, customer: null })}><Plus size={20} aria-hidden="true" />Naya customer</Button>} />
      <Card className="mb-3"><div className="grid sm:grid-cols-4 gap-2">
        <div className="relative sm:col-span-2"><Search size={16} className="absolute left-3 top-4 text-slate-400" aria-hidden="true" /><Input aria-label="Search" placeholder="Naam ya phone" className="pl-9" value={q.search} onChange={set('search')} /></div>
        <Select aria-label="Sort" value={q.sort} onChange={set('sort')}><option value="name">Naam</option><option value="outstanding">Baaki</option><option value="recent">Haal ka</option></Select>
        <Select aria-label="Filter" value={q.archived === 'true' ? 'archived' : q.filter} onChange={(e) => setQ((x) => ({ ...x, page: 1, archived: e.target.value === 'archived' ? 'true' : 'false', filter: e.target.value === 'archived' ? '' : e.target.value }))}><option value="">Sab</option><option value="pending">Pending</option><option value="overdue">Late</option><option value="archived">Archived</option></Select>
      </div></Card>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data ? <SkeletonList /> : data && (data.items.length === 0 ? <Card><EmptyState icon={Users} title="Koi customer nahi" action={<Button onClick={() => setForm({ open: true, customer: null })}>Customer jodein</Button>} /></Card> : (
        <Card className="!p-0 divide-y divide-white/70">{data.items.map((c) => (
          <div key={c.id} className="p-3 flex items-center gap-2">
            <Link to={`/customers/${c.id}`} className="flex-1 min-w-0 min-h-12">
              <p className="font-semibold text-ink-900">{c.name} {c.isDemo && <DemoBadge />} {c.archived && <Badge>Archived</Badge>}</p>
              <p className="text-xs text-slate-500">{c.phone || 'Phone nahi'} · Banaya {fmtDate(c.createdAt)}{c.lastTransactionAt ? ` · Last ${fmtDate(c.lastTransactionAt)}` : ''}</p>
            </Link>
            <p className={`font-bold ${Number(c.outstanding) > 0 ? 'text-red-600' : 'text-slate-500'}`}>{inr(c.outstanding)}</p>
            <Button size="sm" variant="ghost" aria-label="Edit" onClick={() => setForm({ open: true, customer: c })}><Pencil size={16} /></Button>
            <Button size="sm" variant="ghost" aria-label="Archive" onClick={() => archive(c)}><Archive size={16} /></Button>
            <Button size="sm" variant="ghost" aria-label="Delete" onClick={() => setDel(c)}><Trash2 size={16} className="text-red-600" /></Button>
          </div>))}</Card>
      ))}
      {data && <Pager page={q.page} pageSize={25} total={data.total} onPage={(p) => setQ((x) => ({ ...x, page: p }))} />}
      <CustomerForm open={form.open} customer={form.customer} onClose={() => setForm({ open: false, customer: null })} onSaved={reload} />
      <ConfirmDialog open={!!del} danger title="Customer delete karein?" body={del && `${del.name} ko delete karein? Agar hisaab (history) maujood hai to delete nahi hoga — tab Archive karein.`} confirmLabel="Delete" onConfirm={remove} onClose={() => setDel(null)} />
    </div>
  );
}

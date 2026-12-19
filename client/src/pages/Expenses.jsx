import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Undo2 } from 'lucide-react';
import { expApi, bizApi, undoApi } from '../services/api.js';
import { useAsync, useDebounced } from '../hooks/useAsync.js';
import { useToast } from '../context/ToastContext.jsx';
import { Button, Card, ConfirmDialog, EmptyState, ErrorBox, Field, Input, Modal, PageHeader, Pager, Select, SkeletonList, StatusBadge, Badge, DemoBadge } from '../components/ui.jsx';
import { useReconfirm } from '../components/EntryHelpers.jsx';
import { inr, fmtDateTime, istYmd, ymdToIso } from '../utils/format.js';

function ExpenseForm({ open, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ amount: '', category: 'Other', description: '', paymentMode: 'CASH', date: istYmd() });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const { data: cats, reload } = useAsync(() => (open ? bizApi.categories() : Promise.resolve({ defaults: [], custom: [] })), [open]);
  const [newCat, setNewCat] = useState('');
  const rc = useReconfirm(f.amount);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const all = cats ? [...cats.defaults, ...cats.custom.map((c) => c.name)] : ['Other'];
  const addCat = async () => { if (!newCat.trim()) return; try { await bizApi.addCategory(newCat.trim()); setF((x) => ({ ...x, category: newCat.trim() })); setNewCat(''); reload(); } catch (e) { setErr(e.message); } };
  const submit = async () => {
    setBusy(true); setErr('');
    try {
      await expApi.create({ amount: Number(f.amount), category: f.category, description: f.description || undefined, paymentMode: f.paymentMode, date: ymdToIso(f.date), confirmAmount: rc.confirmAmount });
      toast.success('Kharcha record ho gaya.'); onSaved(); onClose(); rc.reset(); setF({ amount: '', category: 'Other', description: '', paymentMode: 'CASH', date: istYmd() });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Naya kharcha" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!(Number(f.amount) > 0) || !rc.ok} onClick={submit}>Save kharcha</Button></>}>
      <Field label="Amount (₹)">{(id) => <Input id={id} inputMode="decimal" value={f.amount} onChange={set('amount')} autoFocus />}</Field>
      <Field label="Category">{(id) => <Select id={id} value={f.category} onChange={set('category')}>{all.map((c) => <option key={c}>{c}</option>)}</Select>}</Field>
      <div className="flex gap-2 mb-3"><Input aria-label="Nayi category" placeholder="Nayi category jodein" value={newCat} onChange={(e) => setNewCat(e.target.value)} /><Button variant="secondary" onClick={addCat}>Add</Button></div>
      <Field label="Payment">{(id) => <Select id={id} value={f.paymentMode} onChange={set('paymentMode')}><option value="CASH">Cash</option><option value="UPI">UPI</option></Select>}</Field>
      <Field label="Date">{(id) => <Input id={id} type="date" max={istYmd()} value={f.date} onChange={set('date')} />}</Field>
      <Field label="Description">{(id) => <Input id={id} value={f.description} onChange={set('description')} />}</Field>
      {rc.field}
      {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
    </Modal>
  );
}

export default function Expenses() {
  const { t } = useTranslation();
  const toast = useToast();
  const [q, setQ] = useState({ search: '', category: '', from: '', to: '', page: 1 });
  const search = useDebounced(q.search);
  const { data: cats } = useAsync(() => bizApi.categories(), []);
  const { data, error, loading, reload } = useAsync(() => expApi.list({ search, category: q.category, from: q.from ? ymdToIso(q.from) : undefined, to: q.to ? new Date(new Date(ymdToIso(q.to)).getTime() + 12 * 3600_000).toISOString() : undefined, page: q.page, pageSize: 25 }), [search, q.category, q.from, q.to, q.page]);
  const [open, setOpen] = useState(false);
  const [undo, setUndo] = useState(null);
  const set = (k) => (e) => setQ((x) => ({ ...x, [k]: e.target.value, page: 1 }));
  const doUndo = async () => { try { await undoApi(undo.id, 'expense'); toast.success('Undo ho gaya.'); reload(); } catch (e) { toast.error(e.message); } setUndo(null); };
  return (
    <div>
      <PageHeader title={t('nav.expenses')} subtitle={data && `Total: ${inr(data.totalAmount)} (${data.total} entries)`} actions={<Button size="lg" onClick={() => setOpen(true)}><Plus size={20} aria-hidden="true" />Naya kharcha</Button>} />
      <Card className="mb-3"><div className="grid sm:grid-cols-4 gap-2">
        <Input aria-label="Search" placeholder="Khojein" value={q.search} onChange={set('search')} />
        <Select aria-label="Category" value={q.category} onChange={set('category')}><option value="">Sab category</option>{cats && [...cats.defaults, ...cats.custom.map((c) => c.name)].map((c) => <option key={c}>{c}</option>)}</Select>
        <Input aria-label="From date" type="date" value={q.from} onChange={set('from')} /><Input aria-label="To date" type="date" value={q.to} onChange={set('to')} />
      </div></Card>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data ? <SkeletonList /> : data && (data.items.length === 0 ? <Card><EmptyState title="Abhi koi kharcha nahi" body="“Aaj 300 rupaye ka kharcha hua” bolein." /></Card> : (
        <Card className="!p-0 divide-y divide-white/70">{data.items.map((e) => (
          <div key={e.id} className="p-3 flex items-center gap-3">
            <div className="flex-1 min-w-0"><p className="font-semibold text-ink-900">{e.category}</p><p className="text-xs text-slate-500 flex flex-wrap gap-1 items-center">{fmtDateTime(e.date)} · {e.description}{e.source === 'VOICE' && <Badge tone="teal">Voice</Badge>}{e.isDemo && <DemoBadge />}</p></div>
            <div className="text-right"><p className="font-bold text-red-600">{inr(e.amount)}</p><StatusBadge status={e.status} /></div>
            {e.status === 'EXECUTED' && <Button size="sm" variant="ghost" aria-label="Undo expense" onClick={() => setUndo(e)}><Undo2 size={16} aria-hidden="true" /></Button>}
          </div>))}</Card>
      ))}
      {data && <Pager page={q.page} pageSize={25} total={data.total} onPage={(p) => setQ((x) => ({ ...x, page: p }))} />}
      <ExpenseForm open={open} onClose={() => setOpen(false)} onSaved={reload} />
      <ConfirmDialog open={!!undo} danger title="Kharcha undo karein?" body={undo && `${inr(undo.amount)} ka reversal entry banega; original history me dikhega.`} confirmLabel="Undo karein" onConfirm={doUndo} onClose={() => setUndo(null)} />
    </div>
  );
}

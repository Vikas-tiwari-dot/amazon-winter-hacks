import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Undo2, Search } from 'lucide-react';
import { salesApi, invApi, custApi, undoApi } from '../services/api.js';
import { useAsync, useDebounced } from '../hooks/useAsync.js';
import { useToast } from '../context/ToastContext.jsx';
import { Button, Card, ConfirmDialog, EmptyState, ErrorBox, Field, Input, Modal, PageHeader, Pager, Select, SkeletonList, StatusBadge, Badge, DemoBadge } from '../components/ui.jsx';
import { useReconfirm } from '../components/EntryHelpers.jsx';
import { inr, fmtDateTime, istYmd, ymdToIso, qty } from '../utils/format.js';

function SaleForm({ open, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ amount: '', productId: '', quantity: '', paymentMode: 'CASH', customerId: '', date: istYmd(), note: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const { data: products } = useAsync(() => (open ? invApi.list({}) : Promise.resolve([])), [open]);
  const { data: customers } = useAsync(() => (open ? custApi.list({ pageSize: 200 }) : Promise.resolve({ items: [] })), [open]);
  const rc = useReconfirm(f.amount);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const pickProduct = (e) => {
    const p = products?.find((x) => x.id === e.target.value);
    setF((x) => ({ ...x, productId: e.target.value, amount: x.amount || (p?.sellingPrice && x.quantity ? String(Number(p.sellingPrice) * Number(x.quantity)) : x.amount) }));
  };
  const submit = async () => {
    setBusy(true); setErr('');
    try {
      const res = await salesApi.create({
        amount: Number(f.amount), productId: f.productId || undefined, quantity: f.quantity ? Number(f.quantity) : undefined, paymentMode: f.paymentMode,
        customerId: f.paymentMode === 'UDHAAR' ? f.customerId || undefined : undefined, date: ymdToIso(f.date), note: f.note || undefined, confirmAmount: rc.confirmAmount,
      });
      res.warnings?.forEach((w) => toast.info(w));
      toast.success('Sale record ho gayi.');
      onSaved(); onClose(); rc.reset();
      setF({ amount: '', productId: '', quantity: '', paymentMode: 'CASH', customerId: '', date: istYmd(), note: '' });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const valid = Number(f.amount) > 0 && rc.ok && (f.paymentMode !== 'UDHAAR' || f.customerId);
  return (
    <Modal open={open} onClose={onClose} title="Nayi sale" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!valid} onClick={submit}>Save sale</Button></>}>
      <Field label="Amount (₹)">{(id) => <Input id={id} inputMode="decimal" value={f.amount} onChange={set('amount')} autoFocus />}</Field>
      <Field label="Product (zaroori nahi)">{(id) => <Select id={id} value={f.productId} onChange={pickProduct}><option value="">—</option>{products?.map((p) => <option key={p.id} value={p.id}>{p.name} ({qty(p.quantity)} {p.unit})</option>)}</Select>}</Field>
      {f.productId && <Field label="Quantity" hint="Stock isi se kam hoga">{(id) => <Input id={id} inputMode="decimal" value={f.quantity} onChange={set('quantity')} />}</Field>}
      <Field label="Payment">{(id) => <Select id={id} value={f.paymentMode} onChange={set('paymentMode')}><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="UDHAAR">Udhaar</option></Select>}</Field>
      {f.paymentMode === 'UDHAAR' && <Field label="Customer">{(id) => <Select id={id} value={f.customerId} onChange={set('customerId')}><option value="">Chuniye</option>{customers?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>}
      <Field label="Date">{(id) => <Input id={id} type="date" max={istYmd()} value={f.date} onChange={set('date')} />}</Field>
      <Field label="Note">{(id) => <Input id={id} value={f.note} onChange={set('note')} />}</Field>
      {rc.field}
      {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
    </Modal>
  );
}

export default function Sales() {
  const { t } = useTranslation();
  const toast = useToast();
  const [q, setQ] = useState({ search: '', paymentMode: '', from: '', to: '', page: 1 });
  const search = useDebounced(q.search);
  const { data, error, loading, reload } = useAsync(() => salesApi.list({ ...q, search, from: q.from ? ymdToIso(q.from) : undefined, to: q.to ? new Date(new Date(ymdToIso(q.to)).getTime() + 12 * 3600_000).toISOString() : undefined, pageSize: 25 }), [search, q.paymentMode, q.from, q.to, q.page]);
  const [open, setOpen] = useState(false);
  const [undo, setUndo] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setQ((x) => ({ ...x, [k]: e.target.value, page: 1 }));
  const doUndo = async () => { setBusy(true); try { await undoApi(undo.id, 'sale'); toast.success('Undo ho gaya (reversal entry ban gayi).'); setUndo(null); reload(); } catch (e) { toast.error(e.message); setUndo(null); } finally { setBusy(false); } };

  return (
    <div>
      <PageHeader title={t('nav.sales')} subtitle={data && `Total: ${inr(data.totalAmount)} (${data.total} entries)`} actions={<Button size="lg" onClick={() => setOpen(true)}><Plus size={20} aria-hidden="true" />Nayi sale</Button>} />
      <Card className="mb-3">
        <div className="grid sm:grid-cols-4 gap-2">
          <div className="relative sm:col-span-2"><Search size={16} className="absolute left-3 top-4 text-slate-400" aria-hidden="true" /><Input aria-label="Search" placeholder="Product / note khojein" className="pl-9" value={q.search} onChange={set('search')} /></div>
          <Select aria-label="Payment mode" value={q.paymentMode} onChange={set('paymentMode')}><option value="">Sab payment</option><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="UDHAAR">Udhaar</option></Select>
          <div className="flex gap-2"><Input aria-label="From date" type="date" value={q.from} onChange={set('from')} /><Input aria-label="To date" type="date" value={q.to} onChange={set('to')} /></div>
        </div>
      </Card>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data ? <SkeletonList /> : data && (data.items.length === 0 ? <Card><EmptyState title="Abhi koi sale nahi" body="“Aaj 500 rupaye ki sale hui” bolein ya 'Nayi sale' dabayein." /></Card> : (
        <Card className="!p-0 divide-y divide-white/70">
          {data.items.map((s) => (
            <div key={s.id} className="p-3 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-ink-900 truncate">{s.productName || 'Sale'} {s.quantity && <span className="text-slate-500 font-normal">× {qty(s.quantity)} {s.unit}</span>}</p>
                <p className="text-xs text-slate-500 flex flex-wrap gap-1 items-center">{fmtDateTime(s.date)} · <Badge tone="slate">{s.paymentMode}</Badge>{s.customer && <span>· {s.customer.name}</span>}{s.source === 'VOICE' && <Badge tone="teal">Voice</Badge>}{s.isDemo && <DemoBadge />}</p>
              </div>
              <div className="text-right"><p className={`font-bold ${Number(s.amount) < 0 ? 'text-red-600' : 'text-emerald-600'}`}>{inr(s.amount)}</p><StatusBadge status={s.status} /></div>
              {s.status === 'EXECUTED' && <Button size="sm" variant="ghost" aria-label="Undo sale" onClick={() => setUndo(s)}><Undo2 size={16} aria-hidden="true" /></Button>}
            </div>
          ))}
        </Card>
      ))}
      {data && <Pager page={q.page} pageSize={25} total={data.total} onPage={(p) => setQ((x) => ({ ...x, page: p }))} />}
      <SaleForm open={open} onClose={() => setOpen(false)} onSaved={reload} />
      <ConfirmDialog open={!!undo} danger loading={busy} title="Sale undo karein?" body={undo && `${inr(undo.amount)} ki sale ka reversal entry banega (original record history me dikhta rahega). Stock bhi wapas jodega.`} confirmLabel="Undo karein" onConfirm={doUndo} onClose={() => setUndo(null)} />
    </div>
  );
}

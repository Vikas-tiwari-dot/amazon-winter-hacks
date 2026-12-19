import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Timer, TriangleAlert } from 'lucide-react';
import { Button, Card, Field, Input, Modal, Select, AmountReconfirm } from './ui.jsx';
import { custApi, invApi, bizApi } from '../services/api.js';
import { inr, fmtDate, ymdToIso, istYmd } from '../utils/format.js';

const INTENT_LABEL = {
  ADD_CREDIT: 'Udhaar', RECORD_REPAYMENT: 'Repayment', ADD_SALE: 'Sale', ADD_EXPENSE: 'Kharcha', ADD_STOCK: 'Stock in', REMOVE_STOCK: 'Stock out', UPDATE_STOCK: 'Stock set', UNDO: 'Undo',
};

function useCountdown(expiresAt) {
  const [s, setS] = useState(() => Math.max(0, Math.round((new Date(expiresAt) - Date.now()) / 1000)));
  useEffect(() => {
    setS(Math.max(0, Math.round((new Date(expiresAt) - Date.now()) / 1000)));
    const id = setInterval(() => setS(Math.max(0, Math.round((new Date(expiresAt) - Date.now()) / 1000))), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  return s;
}

function EditModal({ pending, open, onClose, onSave }) {
  const p = pending.payload;
  const [f, setF] = useState({});
  const [lists, setLists] = useState({ customers: [], products: [], cats: [] });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!open) return;
    setF({ amount: p.amount ?? '', quantity: p.quantity ?? '', customerId: p.customerId ?? '', productId: p.productId ?? '', category: p.category ?? '', date: p.date ? istYmd(p.date) : '' });
    Promise.all([custApi.list({ pageSize: 200 }), invApi.list({}), bizApi.categories()]).then(([c, pr, ca]) => setLists({ customers: c.items, products: pr, cats: [...ca.defaults, ...ca.custom.map((x) => x.name)] })).catch(() => {});
  }, [open, p]);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    setSaving(true); setErr('');
    const patch = {};
    if (f.amount !== '' && Number(f.amount) !== Number(p.amount)) patch.amount = Number(f.amount);
    if (f.quantity !== '' && Number(f.quantity) !== Number(p.quantity)) patch.quantity = Number(f.quantity);
    if (f.customerId && f.customerId !== p.customerId) patch.customerId = f.customerId;
    if (f.productId && f.productId !== p.productId) patch.productId = f.productId;
    if (f.category && f.category !== p.category) patch.category = f.category;
    if (f.date && f.date !== (p.date ? istYmd(p.date) : '')) patch.date = ymdToIso(f.date);
    try { if (Object.keys(patch).length) await onSave(patch); onClose(); } catch (e) { setErr(e.message); } finally { setSaving(false); }
  };
  const hasCustomer = ['ADD_CREDIT', 'RECORD_REPAYMENT'].includes(p.intent) && !p.createCustomer;
  const hasProduct = ['ADD_STOCK', 'REMOVE_STOCK', 'UPDATE_STOCK', 'ADD_SALE'].includes(p.intent) && !p.createProduct;
  return (
    <Modal open={open} onClose={onClose} title="Badlein / Change" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={saving} onClick={save}>Save</Button></>}>
      {hasCustomer && <Field label="Customer">{(id) => <Select id={id} value={f.customerId} onChange={set('customerId')}>{lists.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>}
      {hasProduct && <Field label="Product">{(id) => <Select id={id} value={f.productId} onChange={set('productId')}><option value="">—</option>{lists.products.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>}
      {p.amount != null && <Field label="Amount (₹)">{(id) => <Input id={id} inputMode="decimal" value={f.amount} onChange={set('amount')} />}</Field>}
      {p.quantity != null && <Field label={`Quantity ${p.unit || ''}`}>{(id) => <Input id={id} inputMode="decimal" value={f.quantity} onChange={set('quantity')} />}</Field>}
      {p.intent === 'ADD_EXPENSE' && <Field label="Category">{(id) => <Select id={id} value={f.category} onChange={set('category')}>{lists.cats.map((c) => <option key={c}>{c}</option>)}</Select>}</Field>}
      {p.intent !== 'UNDO' && <Field label="Date">{(id) => <Input id={id} type="date" max={istYmd()} value={f.date} onChange={set('date')} />}</Field>}
      {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
    </Modal>
  );
}

export default function ConfirmCard({ pending, status, needsTap, errorCode, onConfirm, onCancel, onEdit }) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState('');
  const [ack, setAck] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pw, setPw] = useState('');
  const secs = useCountdown(pending.expiresAt);
  const p = pending.payload;
  const busy = status === 'executing';
  // the server re-evaluates the threshold at confirm time, so it may ask for the typed amount even if the card did not
  const mustRetype = pending.requiresExtraConfirm || errorCode === 'EXTRA_CONFIRM_REQUIRED';
  const mustStepUp = pending.requiresStepUp || errorCode === 'STEP_UP_REQUIRED' || errorCode === 'STEP_UP_FAILED';
  const typedOk = !mustRetype || Number(typed.replaceAll(',', '')) === Number(p.amount);
  const dupOk = !pending.duplicateWarning || ack;
  const stepOk = !mustStepUp || pw.length > 0;

  return (
    <Card className="!border-2 !border-brand-500" aria-live="polite">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-bold uppercase tracking-wide text-brand-700">{INTENT_LABEL[p.intent] || p.intent} · {t('voice.confirmQ')}</span>
        <span className="text-xs text-slate-500 flex items-center gap-1"><Timer size={14} aria-hidden="true" />{t('voice.expiresIn')} {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}</span>
      </div>
      <p className="text-lg font-semibold text-ink-900 mb-3">{pending.summary}</p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm mb-3">
        {p.customerName && <><dt className="text-slate-500">Customer</dt><dd className="font-semibold">{p.customerName}{p.createCustomer ? ' (naya)' : ''}</dd></>}
        {p.productName && <><dt className="text-slate-500">Product</dt><dd className="font-semibold">{p.productName}{p.createProduct ? ' (naya)' : ''}</dd></>}
        {p.amount != null && <><dt className="text-slate-500">Amount</dt><dd className="font-semibold">{inr(p.amount)}</dd></>}
        {p.quantity != null && <><dt className="text-slate-500">Quantity</dt><dd className="font-semibold">{p.quantity} {p.unit || ''}</dd></>}
        {p.category && <><dt className="text-slate-500">Category</dt><dd className="font-semibold">{p.category}</dd></>}
        {p.paymentMode && p.intent === 'ADD_SALE' && <><dt className="text-slate-500">Payment</dt><dd className="font-semibold">{p.paymentMode}</dd></>}
        <dt className="text-slate-500">Date</dt><dd className="font-semibold">{fmtDate(p.date || new Date())}</dd>
      </dl>
      {pending.duplicateWarning && (
        <label className="flex items-start gap-2 rounded-2xl bg-amber-50 border border-amber-300 p-3 mb-3 text-sm">
          <TriangleAlert size={18} className="text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="flex-1">{t('voice.duplicateWarn')}<br /><span className="flex items-center gap-2 mt-1 font-semibold"><input type="checkbox" className="w-5 h-5" checked={ack} onChange={(e) => setAck(e.target.checked)} />{t('voice.doItAnyway')}</span></span>
        </label>
      )}
      {mustRetype && <AmountReconfirm amount={p.amount} value={typed} onChange={setTyped} />}
      {mustStepUp && (
        <div className="rounded-2xl border-2 border-red-300 bg-red-50 p-3 mb-3">
          <p className="text-sm font-semibold text-red-900 mb-2">Bahut badi rakam: security ke liye apna password daalein</p>
          <Input type="password" autoComplete="current-password" aria-label="Password" placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} />
          {errorCode === 'STEP_UP_FAILED' && <p className="text-xs text-red-700 mt-1" role="alert">Password galat hai.</p>}
        </div>
      )}
      {needsTap && <p className="text-sm text-amber-800 mb-2" role="status">Voice se "haan" kaafi nahi hai — neeche Confirm dabayein.</p>}
      <div className="flex flex-wrap gap-2">
        <Button data-testid="confirm-pending" size="lg" className="flex-1" loading={busy} disabled={!typedOk || !dupOk || !stepOk || secs === 0} onClick={() => onConfirm({ confirmAmount: mustRetype ? typed : undefined, acknowledgeDuplicate: ack, stepUpPassword: mustStepUp ? pw : undefined })}>{t('voice.confirmBtn')}</Button>
        {p.intent !== 'UNDO' && <Button size="lg" variant="secondary" disabled={busy} onClick={() => setEditing(true)}><Pencil size={18} aria-hidden="true" />{t('voice.editBtn')}</Button>}
        <Button size="lg" variant="ghost" disabled={busy} onClick={onCancel}>{t('voice.cancelBtn')}</Button>
      </div>
      {editing && <EditModal pending={pending} open={editing} onClose={() => setEditing(false)} onSave={onEdit} />}
    </Card>
  );
}

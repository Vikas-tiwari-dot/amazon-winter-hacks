import { useEffect, useState } from 'react';
import { creditApi, custApi } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';
import { Button, Field, Input, Modal, Select } from './ui.jsx';
import { useReconfirm } from './EntryHelpers.jsx';
import { inr, istYmd, ymdToIso } from '../utils/format.js';

// kind: 'credit' (udhaar diya) | 'repay' (wapas mila). customer: optional preselected customer.
export default function CreditModal({ open, kind, customer, onClose, onSaved }) {
  const toast = useToast();
  const [customers, setCustomers] = useState([]);
  const [f, setF] = useState({ customerId: '', amount: '', note: '', date: istYmd() });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const rc = useReconfirm(f.amount);
  useEffect(() => {
    if (!open) return;
    setF({ customerId: customer?.id || '', amount: '', note: '', date: istYmd() }); setErr(''); rc.reset();
    if (!customer) custApi.list({ pageSize: 200 }).then((r) => setCustomers(r.items)).catch(() => {});
  }, [open, customer]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const current = customer || customers.find((c) => c.id === f.customerId);
  const submit = async () => {
    setBusy(true); setErr('');
    try {
      const body = { customerId: f.customerId, amount: Number(f.amount), note: f.note || undefined, date: ymdToIso(f.date), confirmAmount: rc.confirmAmount };
      const r = kind === 'credit' ? await creditApi.credit(body) : await creditApi.repay(body);
      r.warnings?.forEach((w) => toast.info(w));
      toast.success(kind === 'credit' ? 'Udhaar add ho gaya.' : `Repayment record ho gaya. Baaki: ${inr(r.outstanding)}`);
      onSaved?.(); onClose();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={kind === 'credit' ? 'Udhaar diya' : 'Paise wapas mile'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!f.customerId || !(Number(f.amount) > 0) || !rc.ok} onClick={submit}>Save</Button></>}>
      {customer ? <p className="font-semibold mb-3">{customer.name} <span className="text-slate-500 font-normal">(baaki {inr(customer.outstanding)})</span></p> : (
        <Field label="Customer">{(id) => <Select id={id} value={f.customerId} onChange={set('customerId')}><option value="">Chuniye</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name} — {inr(c.outstanding)}</option>)}</Select>}</Field>)}
      {kind === 'repay' && current && <p className="text-xs text-slate-500 mb-2">Zyada se zyada {inr(current.outstanding)} wapas ho sakta hai.</p>}
      <Field label="Amount (₹)">{(id) => <Input id={id} inputMode="decimal" value={f.amount} onChange={set('amount')} autoFocus />}</Field>
      <Field label="Date">{(id) => <Input id={id} type="date" max={istYmd()} value={f.date} onChange={set('date')} />}</Field>
      <Field label="Note">{(id) => <Input id={id} value={f.note} onChange={set('note')} />}</Field>
      {rc.field}
      {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
    </Modal>
  );
}

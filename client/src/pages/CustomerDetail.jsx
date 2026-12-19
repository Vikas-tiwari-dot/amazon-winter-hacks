import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, HandCoins, ArrowDownLeft, MessageCircle, Copy, FileDown, Share2, Pencil, Undo2 } from 'lucide-react';
import { custApi, downloadBlob, undoApi } from '../services/api.js';
import { useAsync } from '../hooks/useAsync.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Badge, Button, Card, ConfirmDialog, ErrorBox, Modal, SkeletonList, Stat, StatusBadge, DemoBadge } from '../components/ui.jsx';
import CreditModal from '../components/CreditModal.jsx';
import { CustomerForm } from './Customers.jsx';
import { inr, fmtDate } from '../utils/format.js';

export default function CustomerDetail() {
  const { id } = useParams();
  const { settings } = useAuth();
  const toast = useToast();
  const { data: l, error, loading, reload } = useAsync(() => custApi.ledger(id), [id]);
  const [modal, setModal] = useState(null);
  const [edit, setEdit] = useState(false);
  const [reminder, setReminder] = useState(null);
  const [undo, setUndo] = useState(null);
  const c = l?.customer;

  const openReminder = async () => { try { setReminder(await custApi.reminder(id, settings.language)); } catch (e) { toast.error(e.message); } };
  const file = async (format) => { try { downloadBlob(await custApi.ledgerFile(id, format), `khata-${c.name}.${format}`); } catch (e) { toast.error(e.message); } };
  const share = async () => {
    const { text } = await custApi.ledgerText(id);
    if (navigator.share) { try { await navigator.share({ title: `Khata: ${c.name}`, text }); return; } catch { /* cancelled */ } }
    await navigator.clipboard?.writeText(text); toast.success('Khata text copy ho gaya.');
  };
  const doUndo = async () => { try { await undoApi(undo.id, 'credit'); toast.success('Undo ho gaya (reversal entry).'); reload(); } catch (e) { toast.error(e.message); } setUndo(null); };

  return (
    <div>
      <Link to="/customers" className="inline-flex items-center gap-1 text-sm text-brand-700 font-semibold mb-2 min-h-10"><ArrowLeft size={16} aria-hidden="true" />Customers</Link>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !l && <SkeletonList />}
      {c && (<>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div><h1 className="text-2xl font-bold text-ink-900 flex items-center gap-2">{c.name} {c.isDemo && <DemoBadge />} {c.archived && <Badge>Archived</Badge>}</h1>
            <p className="text-sm text-slate-600">{c.phone || 'Phone nahi'}{c.creditLimit ? ` · Limit ${inr(c.creditLimit)}` : ''}{c.promisedDate ? ` · Vaada ${fmtDate(c.promisedDate)}` : ''}</p>{c.notes && <p className="text-sm text-slate-500">{c.notes}</p>}</div>
          <Button variant="secondary" onClick={() => setEdit(true)}><Pencil size={16} aria-hidden="true" />Edit</Button>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Stat label="Kul udhaar" value={inr(l.summary.totalCredit)} /><Stat label="Kul wapas" value={inr(l.summary.totalRepayment)} tone="green" /><Stat label="Baaki" value={inr(l.summary.outstanding)} tone={Number(l.summary.outstanding) > 0 ? 'red' : undefined} />
        </div>
        <div className="flex flex-wrap gap-2 my-3">
          <Button size="lg" onClick={() => setModal('credit')}><HandCoins size={18} aria-hidden="true" />Udhaar diya</Button>
          <Button size="lg" variant="secondary" onClick={() => setModal('repay')}><ArrowDownLeft size={18} aria-hidden="true" />Wapas mila</Button>
          <Button size="lg" variant="secondary" disabled={Number(l.summary.outstanding) <= 0} onClick={openReminder}><MessageCircle size={18} aria-hidden="true" />Reminder</Button>
          <Button variant="ghost" onClick={() => file('csv')}><FileDown size={16} aria-hidden="true" />CSV</Button>
          <Button variant="ghost" onClick={() => file('pdf')}><FileDown size={16} aria-hidden="true" />PDF</Button>
          <Button variant="ghost" onClick={share}><Share2 size={16} aria-hidden="true" />Share</Button>
        </div>
        <Card className="!p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Khata ledger</caption>
            <thead className="bg-slate-50 text-slate-600 text-left"><tr><th className="p-3">Tareekh</th><th className="p-3">Type</th><th className="p-3 text-right">Amount</th><th className="p-3 text-right">Baaki</th><th className="p-3">Status</th><th className="p-3"><span className="sr-only">Undo</span></th></tr></thead>
            <tbody className="divide-y divide-white/70">
              {l.rows.length === 0 && <tr><td colSpan="6" className="p-6 text-center text-slate-500">Abhi koi entry nahi.</td></tr>}
              {[...l.rows].reverse().map((r) => (
                <tr key={r.id} className={r.reversed ? 'text-slate-400 line-through decoration-slate-300' : ''}>
                  <td className="p-3 whitespace-nowrap">{fmtDate(r.date)}</td>
                  <td className="p-3">{r.kind === 'CREDIT' ? 'Udhaar' : r.kind === 'REPAYMENT' ? 'Wapas' : 'Undo'}{r.note ? <span className="block text-xs text-slate-500 no-underline">{r.note}</span> : null}</td>
                  <td className={`p-3 text-right font-semibold ${Number(r.delta) > 0 ? 'text-red-600' : 'text-emerald-600'}`}>{Number(r.delta) > 0 ? '+' : '−'}{inr(r.amount)}</td>
                  <td className="p-3 text-right">{inr(r.balance)}</td><td className="p-3"><StatusBadge status={r.status} /></td>
                  <td className="p-3">{r.status === 'EXECUTED' && <Button size="sm" variant="ghost" aria-label="Undo entry" onClick={() => setUndo(r)}><Undo2 size={16} /></Button>}</td>
                </tr>))}
            </tbody>
          </table>
        </Card>
        <CreditModal open={!!modal} kind={modal} customer={c} onClose={() => setModal(null)} onSaved={reload} />
        <CustomerForm open={edit} customer={c} onClose={() => setEdit(false)} onSaved={reload} />
        <ConfirmDialog open={!!undo} danger title="Entry undo karein?" body={undo && `${inr(undo.amount)} ki entry ka reversal banega. Original khata me dikhta rahega.`} confirmLabel="Undo karein" onConfirm={doUndo} onClose={() => setUndo(null)} />
        <Modal open={!!reminder} onClose={() => setReminder(null)} title="WhatsApp reminder" footer={<>
          <Button variant="secondary" onClick={() => { navigator.clipboard?.writeText(reminder.text); toast.success('Copy ho gaya.'); }}><Copy size={16} aria-hidden="true" />Copy</Button>
          {reminder?.whatsappLink ? <a href={reminder.whatsappLink} target="_blank" rel="noreferrer" className="inline-flex items-center min-h-12 px-4 rounded-xl bg-emerald-600 text-white font-semibold">WhatsApp kholein</a> : <span className="text-sm text-slate-500 self-center">Phone number jodein</span>}</>}>
          <p className="whitespace-pre-wrap rounded-xl bg-slate-50 border border-slate-200 p-3">{reminder?.text}</p>
          <p className="text-xs text-slate-500 mt-2">Ye message apne aap nahi bheja jata. WhatsApp me khulega; bhejna aapke haath me hai.</p>
        </Modal>
      </>)}
    </div>
  );
}

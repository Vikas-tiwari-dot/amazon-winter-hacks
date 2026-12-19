import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Volume2, FileDown, Info } from 'lucide-react';
import { reportApi, downloadBlob } from '../services/api.js';
import { useAsync } from '../hooks/useAsync.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Button, Card, ErrorBox, Input, PageHeader, Skeleton, SkeletonCards, Stat, Tabs, EmptyState } from '../components/ui.jsx';
import { inr, fmtDate, istYmd, daysAgoYmd, qty } from '../utils/format.js';
import { speak, speechSupport } from '../utils/speech.js';

const SalesExpenseChart = lazy(() => import('../components/Charts.jsx').then((m) => ({ default: m.SalesExpenseChart })));
const PieBreakdown = lazy(() => import('../components/Charts.jsx').then((m) => ({ default: m.PieBreakdown })));

export default function Reports() {
  const { t } = useTranslation();
  const { settings } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('daily');
  const [date, setDate] = useState(istYmd());
  const [month, setMonth] = useState(istYmd().slice(0, 7));
  const [range, setRange] = useState({ from: daysAgoYmd(29), to: istYmd() });
  const lang = settings.language;
  const { data: r, error, loading, reload } = useAsync(() => ({
    daily: () => reportApi.daily({ date, lang }), weekly: () => reportApi.weekly({ date, lang }), monthly: () => reportApi.monthly({ month, lang }), range: () => reportApi.range({ ...range, lang }),
  }[tab]()), [tab, date, month, range.from, range.to, lang]);

  const exportFile = async (format) => {
    const p = tab === 'range' ? range : tab === 'monthly' ? { from: `${month}-01`, to: istYmd(new Date(new Date(`${month}-01T12:00:00+05:30`).setMonth(new Date(`${month}-01T12:00:00+05:30`).getMonth() + 1) - 86_400_000)) } : tab === 'weekly' ? { from: daysAgoYmd(6), to: istYmd() } : { from: date, to: date };
    try { downloadBlob(await reportApi.file({ ...p, format }), `sarathi-report.${format}`); } catch (e) { toast.error(e.message); }
  };
  return (
    <div>
      <PageHeader title={t('nav.reports')} actions={<>
        {r && speechSupport.synthesis && <Button variant="secondary" onClick={() => speak(r.speech, { lang, rate: settings.speechRate, voiceName: settings.voiceName })}><Volume2 size={18} aria-hidden="true" />Sunao</Button>}
        <Button variant="secondary" onClick={() => exportFile('csv')}><FileDown size={18} aria-hidden="true" />CSV</Button>
        <Button variant="secondary" onClick={() => exportFile('pdf')}><FileDown size={18} aria-hidden="true" />PDF</Button></>} />
      <Card className="mb-3">
        <Tabs value={tab} onChange={setTab} options={[{ value: 'daily', label: 'Din' }, { value: 'weekly', label: 'Hafta' }, { value: 'monthly', label: 'Mahina' }, { value: 'range', label: 'Range' }]} />
        <div className="mt-3 flex flex-wrap gap-2 items-center">
          {(tab === 'daily' || tab === 'weekly') && <Input aria-label="Date" type="date" max={istYmd()} value={date} onChange={(e) => setDate(e.target.value)} className="!w-auto" />}
          {tab === 'monthly' && <Input aria-label="Month" type="month" max={istYmd().slice(0, 7)} value={month} onChange={(e) => setMonth(e.target.value)} className="!w-auto" />}
          {tab === 'range' && <><Input aria-label="From" type="date" max={range.to} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} className="!w-auto" /><span>→</span><Input aria-label="To" type="date" min={range.from} max={istYmd()} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} className="!w-auto" /></>}
          {r && <span className="text-sm text-slate-500">{fmtDate(r.range.from)} – {fmtDate(new Date(new Date(r.range.to).getTime() - 1))}</span>}
        </div>
      </Card>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !r && <SkeletonCards n={6} />}
      {r && (<>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="Total sale" value={inr(r.totals.sales)} tone="green" sub={`${r.totals.salesCount} entries`} />
          <Stat label="Total kharcha" value={inr(r.totals.expenses)} sub={`${r.totals.expenseCount} entries`} />
          <Stat label="Estimated profit" value={inr(r.totals.estimatedProfit)} tone={Number(r.totals.estimatedProfit) < 0 ? 'red' : undefined} sub="estimated" />
          <Stat label="Udhaar baaki (abhi)" value={inr(r.outstandingNow)} tone={Number(r.outstandingNow) > 0 ? 'red' : undefined} />
          <Stat label="Wapas mile" value={inr(r.totals.repayments)} />
          <Stat label="Naya udhaar diya" value={inr(r.totals.creditGiven)} />
          <Stat label="Stock items" value={r.inventory.items} sub={`${r.inventory.lowStock} kam stock`} />
          <Stat label="Stock value (kharid bhaav)" value={inr(r.inventory.stockValueAtCost)} />
        </div>
        <Card className="mt-3 bg-slate-50 flex gap-2 text-sm text-slate-600"><Info size={16} className="shrink-0 mt-0.5" aria-hidden="true" /><p>{r.profitNote}</p></Card>
        {r.marginEstimate && <Card className="mt-3"><h2 className="font-bold text-ink-900">Margin estimate (optional)</h2><p className="text-xl font-bold">{inr(r.marginEstimate.amount)}</p><p className="text-xs text-slate-500">{r.marginEstimate.note}</p></Card>}
        <Card className="mt-3"><h2 className="font-bold text-ink-900 mb-2">Sale vs kharcha</h2><Suspense fallback={<Skeleton className="h-60" />}><SalesExpenseChart series={r.series} /></Suspense></Card>
        <div className="grid lg:grid-cols-2 gap-3 mt-3">
          <Card><h2 className="font-bold text-ink-900 mb-2">Payment mode split</h2>{r.paymentSplit.filter((p) => p.amount > 0).length ? <Suspense fallback={<Skeleton className="h-52" />}><PieBreakdown data={r.paymentSplit.filter((p) => p.amount > 0)} nameKey="mode" label="Payment mode split" /></Suspense> : <EmptyState title="Data nahi" />}</Card>
          <Card><h2 className="font-bold text-ink-900 mb-2">Category-wise kharcha</h2>{r.expenseByCategory.filter((p) => p.amount > 0).length ? <Suspense fallback={<Skeleton className="h-52" />}><PieBreakdown data={r.expenseByCategory.filter((p) => p.amount > 0)} nameKey="category" label="Expenses by category" /></Suspense> : <EmptyState title="Data nahi" />}</Card>
        </div>
        <Card className="mt-3"><h2 className="font-bold text-ink-900 mb-2">Top bikne wale products</h2>
          {r.topProducts.length ? <ul className="divide-y divide-white/70">{r.topProducts.map((p) => <li key={p.productId} className="py-2 flex justify-between"><span className="font-semibold">{p.name} <span className="text-xs text-slate-500">({qty(p.quantity)} {p.unit})</span></span><span>{inr(p.amount)}</span></li>)}</ul> : <p className="text-sm text-slate-500">Product-wise sale ka data nahi (sale ke saath product chuniye).</p>}</Card>
      </>)}
    </div>
  );
}

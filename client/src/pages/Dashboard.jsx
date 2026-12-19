import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Mic, Volume2, AlertTriangle, Sparkles, Boxes, TrendingUp, ShoppingBag, HandCoins, ArrowUpRight, BarChart3, Bot } from 'lucide-react';
import { dashApi } from '../services/api.js';
import { useAsync } from '../hooks/useAsync.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, Card, DemoBadge, EmptyState, ErrorBox, SkeletonCards, SkeletonList, Stat, Tabs, Skeleton } from '../components/ui.jsx';
import Orb from '../components/Orb.jsx';
import TxList from '../components/TxList.jsx';
import { inr, fmtDate } from '../utils/format.js';
import { speak, speechSupport } from '../utils/speech.js';

const SalesExpenseChart = lazy(() => import('../components/Charts.jsx').then((m) => ({ default: m.SalesExpenseChart })));

export default function Dashboard() {
  const { t } = useTranslation();
  const { settings, business } = useAuth();
  const [days, setDays] = useState(7);
  const { data: d, error, loading, reload } = useAsync(() => dashApi.summary(days, settings.language), [days, settings.language]);

  const empty = d && d.recent.length === 0 && d.today.inventoryItems === 0 && Number(d.today.outstanding) === 0;
  return (
    <div>
      {/* hero */}
      <div className="flex items-start justify-between gap-3">
        <h1 className="text-[2rem] sm:text-4xl font-bold leading-tight text-ink-900">
          {t('hero.a')} <span className="text-brand-500">{t('hero.accent')}</span><br />{t('hero.b')}
        </h1>
        <div className="shrink-0 pt-1"><Orb size={72} /></div>
      </div>
      <p className="text-sm text-slate-600 mt-1">{business?.name} · {fmtDate(new Date())} {d?.hasDemoData && <DemoBadge />}</p>

      {/* quick chips */}
      <div className="flex gap-2 mt-4 overflow-x-auto no-scrollbar pb-1" role="navigation" aria-label="Quick links">
        <span className="shrink-0 inline-flex items-center min-h-12 px-5 rounded-full glass-strong font-semibold">{t('nav.dashboard')}</span>
        {[['/voice', Mic, t('nav.voice')], ['/sales', ShoppingBag, t('nav.sales')], ['/udhaar', HandCoins, t('nav.udhaar')], ['/reports', BarChart3, t('nav.reports')]].map(([to, I, label]) => (
          <Link key={to} to={to} aria-label={label} className="shrink-0 inline-flex items-center gap-2 min-h-12 px-4 rounded-full glass hover:bg-white/90 font-semibold text-ink-800"><I size={20} aria-hidden="true" /><span className="hidden sm:inline">{label}</span></Link>))}
      </div>

      {/* quick action cards */}
      <h2 className="sr-only">{t('hero.quick')}</h2>
      <div className="flex gap-3 mt-3 overflow-x-auto no-scrollbar pb-2">
        {[['/voice', Bot, 'Voice se hisaab likhein', 'Bolo aur record karo'], ['/udhaar', HandCoins, 'Udhaar likhein', 'Customer ka khata'], ['/inventory', Boxes, 'Stock dekhein', 'Kam stock alert'], ['/reports', BarChart3, 'Reports', 'Din / hafta / mahina']].map(([to, I, title, sub]) => (
          <Link key={to} to={to} className="shrink-0 w-40 h-44 glass rounded-[1.75rem] p-4 flex flex-col justify-between hover:bg-white/90 transition">
            <div className="flex items-center justify-between"><span className="w-11 h-11 rounded-full bg-white/90 flex items-center justify-center"><I size={22} className="text-brand-600" aria-hidden="true" /></span><span className="w-11 h-11 rounded-full border border-white flex items-center justify-center"><ArrowUpRight size={18} aria-hidden="true" /></span></div>
            <div><p className="font-bold text-ink-900 leading-snug">{title}</p><p className="text-xs text-slate-500 mt-0.5">{sub}</p></div>
          </Link>))}
      </div>
      <div className="flex flex-wrap gap-2 mt-2 mb-4">
        {d && speechSupport.synthesis && <Button variant="secondary" onClick={() => speak(d.speech, { lang: settings.language, rate: settings.speechRate, voiceName: settings.voiceName })}><Volume2 size={18} aria-hidden="true" />{t('dash.speak')}</Button>}
        <Link to="/voice"><Button size="lg"><Mic size={20} aria-hidden="true" />{t('dash.bolo')}</Button></Link>
      </div>
      {business && !business.onboardingDone && <Card className="mb-4 border-brand-500 flex items-center gap-3"><Sparkles className="text-brand-600" aria-hidden="true" /><p className="flex-1 text-sm">Setup abhi poora nahi hua. Do minute me poora karein.</p><Link to="/onboarding"><Button size="sm">Setup</Button></Link></Card>}
      <ErrorBox error={error} onRetry={reload} />
      {loading && !d && <><SkeletonCards n={8} /><div className="mt-4"><SkeletonList /></div></>}
      {d && (<>
        {empty ? <Card><EmptyState icon={Mic} title={t('dash.emptyTitle')} body={t('dash.emptyBody')} action={<Link to="/voice"><Button size="lg"><Mic size={20} aria-hidden="true" />{t('dash.bolo')}</Button></Link>} /></Card> : null}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label={t('dash.todaySales')} value={inr(d.today.sales)} tone="green" />
          <Stat label={t('dash.todayExpenses')} value={inr(d.today.expenses)} />
          <Stat label={t('dash.estProfit')} value={inr(d.today.estimatedProfit)} tone={Number(d.today.estimatedProfit) < 0 ? 'red' : undefined} sub="estimated" />
          <Stat label={t('dash.outstanding')} value={inr(d.today.outstanding)} tone={Number(d.today.outstanding) > 0 ? 'red' : undefined} />
          <Stat label={t('dash.repayments')} value={inr(d.today.repayments)} />
          <Stat label={t('dash.txCount')} value={d.today.transactionCount} />
          <Stat label={t('dash.items')} value={d.today.inventoryItems} />
          <Stat label={t('dash.lowStock')} value={d.today.lowStockCount} tone={d.today.lowStockCount > 0 ? 'red' : undefined} />
        </div>
        <p className="text-xs text-slate-500 mt-2 flex items-center gap-1"><TrendingUp size={12} aria-hidden="true" />{t('dash.profitNote')}</p>

        {d.overdue.length > 0 && (
          <Card className="mt-4 border-red-300 bg-red-50">
            <h2 className="font-bold text-red-800 flex items-center gap-2"><AlertTriangle size={18} aria-hidden="true" />{t('dash.overdue')}</h2>
            <ul className="mt-2 space-y-1">{d.overdue.map((c) => <li key={c.id}><Link className="flex justify-between font-semibold text-red-900" to={`/customers/${c.id}`}><span>{c.name} <span className="text-xs font-normal">(vaada: {fmtDate(c.promisedDate)})</span></span><span>{inr(c.outstanding)}</span></Link></li>)}</ul>
          </Card>
        )}

        <Card className="mt-4">
          <div className="flex items-center justify-between mb-2"><h2 className="font-bold text-ink-900">{t('dash.chart')}</h2><Tabs value={days} onChange={setDays} options={[{ value: 7, label: '7 din' }, { value: 30, label: '30 din' }]} /></div>
          <Suspense fallback={<Skeleton className="h-60" />}><SalesExpenseChart series={d.series} /></Suspense>
        </Card>

        <div className="grid lg:grid-cols-2 gap-4 mt-4">
          <Card>
            <div className="flex items-center justify-between mb-1"><h2 className="font-bold text-ink-900 text-lg">{t('dash.recent')}</h2><Link to="/sales" className="text-sm text-slate-500 hover:underline">{t('hero.seeAll')}</Link></div>
            {d.recent.length ? <TxList items={d.recent} /> : <EmptyState title={t('common.noResults')} />}
          </Card>
          <div className="space-y-4">
            <Card>
              <h2 className="font-bold text-ink-900 mb-2">{t('dash.topCustomers')}</h2>
              {d.topCustomers.length ? <ul className="divide-y divide-white/70">{d.topCustomers.map((c) => <li key={c.id}><Link to={`/customers/${c.id}`} className="flex justify-between py-3 min-h-12 font-semibold"><span>{c.name}</span><span className="text-red-600">{inr(c.outstanding)}</span></Link></li>)}</ul> : <p className="text-sm text-slate-500">Kisi ka udhaar baaki nahi.</p>}
            </Card>
            <Card>
              <h2 className="font-bold text-ink-900 mb-2 flex items-center gap-2"><Boxes size={18} aria-hidden="true" />{t('dash.lowStock')}</h2>
              {d.lowStock.length ? <ul className="divide-y divide-white/70">{d.lowStock.map((p) => <li key={p.id} className="flex justify-between py-2"><span className="font-semibold">{p.name}</span><span className="text-red-600 font-semibold">{Number(p.quantity)} {p.unit}</span></li>)}</ul> : <p className="text-sm text-slate-500">Sab products ka stock theek hai.</p>}
            </Card>
          </div>
        </div>
      </>)}
    </div>
  );
}

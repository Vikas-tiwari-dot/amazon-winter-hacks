import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Search, HandCoins, ArrowDownLeft } from 'lucide-react';
import { custApi } from '../services/api.js';
import { useAsync, useDebounced } from '../hooks/useAsync.js';
import { Badge, Button, Card, EmptyState, ErrorBox, Input, PageHeader, Pager, Select, SkeletonList, Stat, DemoBadge, Tabs } from '../components/ui.jsx';
import CreditModal from '../components/CreditModal.jsx';
import { inr, fmtDate } from '../utils/format.js';

export default function Udhaar() {
  const { t } = useTranslation();
  const [q, setQ] = useState({ search: '', sort: 'outstanding', filter: 'pending', page: 1 });
  const search = useDebounced(q.search);
  const { data, error, loading, reload } = useAsync(() => custApi.list({ ...q, search, filter: q.filter === 'all' ? undefined : q.filter, pageSize: 25 }), [search, q.sort, q.filter, q.page]);
  const [modal, setModal] = useState(null);
  const total = data?.items.reduce((a, c) => a + Number(c.outstanding), 0) ?? 0;
  return (
    <div>
      <PageHeader title={t('nav.udhaar')} subtitle="Customer ka udhaar (khata)" actions={<>
        <Button variant="secondary" size="lg" onClick={() => setModal('repay')}><ArrowDownLeft size={20} aria-hidden="true" />Wapas mila</Button>
        <Button size="lg" onClick={() => setModal('credit')}><HandCoins size={20} aria-hidden="true" />Udhaar diya</Button></>} />
      {data && <div className="grid grid-cols-2 gap-3 mb-3"><Stat label="Is list me baaki" value={inr(total)} tone={total > 0 ? 'red' : undefined} /><Stat label="Customers" value={data.total} /></div>}
      <Card className="mb-3">
        <div className="mb-2"><Tabs value={q.filter} onChange={(v) => setQ((x) => ({ ...x, filter: v, page: 1 }))} options={[{ value: 'pending', label: 'Pending' }, { value: 'overdue', label: 'Late' }, { value: 'all', label: 'Sab' }]} /></div>
        <div className="grid sm:grid-cols-3 gap-2">
          <div className="relative sm:col-span-2"><Search size={16} className="absolute left-3 top-4 text-slate-400" aria-hidden="true" /><Input aria-label="Search" placeholder="Naam ya phone" className="pl-9" value={q.search} onChange={(e) => setQ((x) => ({ ...x, search: e.target.value, page: 1 }))} /></div>
          <Select aria-label="Sort" value={q.sort} onChange={(e) => setQ((x) => ({ ...x, sort: e.target.value }))}><option value="outstanding">Sabse zyada baaki</option><option value="name">Naam</option><option value="recent">Haal ka</option></Select>
        </div>
      </Card>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data ? <SkeletonList /> : data && (data.items.length === 0 ? <Card><EmptyState icon={HandCoins} title="Koi udhaar baaki nahi" body="“Ramesh ko 500 rupaye udhaar diya” bolein." /></Card> : (
        <Card className="!p-0 divide-y divide-white/70">{data.items.map((c) => (
          <Link key={c.id} to={`/customers/${c.id}`} className="p-3 flex items-center gap-3 min-h-16 hover:bg-slate-50">
            <div className="flex-1 min-w-0"><p className="font-semibold text-ink-900">{c.name} {c.isDemo && <DemoBadge />}</p>
              <p className="text-xs text-slate-500">Udhaar {inr(c.totalCredit)} · Wapas {inr(c.totalRepayment)}{c.promisedDate && Number(c.outstanding) > 0 ? ` · Vaada ${fmtDate(c.promisedDate)}` : ''}</p></div>
            <div className="text-right"><p className={`font-bold ${Number(c.outstanding) > 0 ? 'text-red-600' : 'text-emerald-600'}`}>{inr(c.outstanding)}</p>{c.overdue && <Badge tone="red">Late</Badge>}</div>
          </Link>))}</Card>
      ))}
      {data && <Pager page={q.page} pageSize={25} total={data.total} onPage={(p) => setQ((x) => ({ ...x, page: p }))} />}
      <CreditModal open={!!modal} kind={modal} onClose={() => setModal(null)} onSaved={reload} />
    </div>
  );
}

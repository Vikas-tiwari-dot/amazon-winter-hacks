import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BellRing, PackageMinus, Clock, TrendingUp, FileText, Wallet, RefreshCw } from 'lucide-react';
import { notifApi } from '../services/api.js';
import { useAsync } from '../hooks/useAsync.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Badge, Button, Card, EmptyState, ErrorBox, PageHeader, SkeletonList } from '../components/ui.jsx';
import { fmtDateTime } from '../utils/format.js';

const ICON = { low_stock: PackageMinus, overdue: Clock, unusual_expense: TrendingUp, daily_summary: FileText, weekly_summary: FileText, udhaar_reminder: Wallet };
export const notifyChanged = () => window.dispatchEvent(new CustomEvent('sarathi:notifications-changed'));

export default function Notifications() {
  const { t } = useTranslation();
  const toast = useToast();
  const { can } = useAuth();
  const { data, error, loading, reload } = useAsync(() => notifApi.list({ limit: 50 }), []);
  const [busy, setBusy] = useState('');
  const run = async (key, fn, onOk) => { setBusy(key); try { const r = await fn(); onOk?.(r); reload(); notifyChanged(); } catch (e) { toast.error(e.message); } finally { setBusy(''); } };

  return (
    <div>
      <PageHeader title={t('notifications.title')} subtitle={t('notifications.subtitle')} actions={
        <>
          {can('notification.manage') && <Button variant="secondary" loading={busy === 'run'} onClick={() => run('run', () => notifApi.runChecks({ force: true }), (r) => toast.success(r.created ? t('notifications.created', { n: r.created }) : t('notifications.none')))}><RefreshCw size={15} aria-hidden="true" />{busy === 'run' ? t('notifications.running') : t('notifications.runChecks')}</Button>}
          {data?.some((n) => !n.read) && <Button variant="secondary" loading={busy === 'all'} onClick={() => run('all', () => notifApi.readAll())}>{t('notifications.markAll')}</Button>}
        </>
      } />
      {loading && <SkeletonList />}
      {error && <ErrorBox error={error} onRetry={reload} />}
      {data && !data.length && <EmptyState icon={BellRing} title={t('notifications.empty')} />}
      <ul className="space-y-2">
        {data?.map((n) => {
          const Icon = ICON[n.type] || BellRing;
          return (
            <li key={n.id}>
              <Card className={`flex gap-3 items-start ${n.read ? 'opacity-70' : ''}`} data-testid={`notification-${n.type}`}>
                <Icon size={20} className={n.severity === 'WARN' ? 'text-amber-600 mt-0.5' : 'text-brand-600 mt-0.5'} aria-hidden="true" />
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-ink-900 flex items-center gap-2">{n.title}{!n.read && <Badge tone="teal">{t('notifications.unread')}</Badge>}</p>
                  <p className="text-sm text-slate-700">{n.body}</p>
                  <p className="text-xs text-slate-500 mt-1">{fmtDateTime(n.createdAt)}</p>
                </div>
                {!n.read && <Button size="sm" variant="secondary" loading={busy === n.id} onClick={() => run(n.id, () => notifApi.read(n.id))} aria-label={`${t('notifications.markAll')}: ${n.title}`}>✓</Button>}
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

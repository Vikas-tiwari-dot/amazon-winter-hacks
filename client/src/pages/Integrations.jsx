import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plug } from 'lucide-react';
import { integrationApi } from '../services/api.js';
import { useAsync } from '../hooks/useAsync.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Badge, Button, Card, ErrorBox, PageHeader, SkeletonList } from '../components/ui.jsx';
import { fmtDateTime } from '../utils/format.js';

const TONE = { MOCK: 'amber', CONFIGURED_UNVERIFIED: 'slate', VERIFIED: 'green', FAILED: 'red' };

export default function Integrations() {
  const { t } = useTranslation();
  const toast = useToast();
  const { can } = useAuth();
  const { data, error, loading, reload } = useAsync(() => integrationApi.status(), []);
  const [busy, setBusy] = useState('');
  async function test(service) {
    setBusy(service);
    try { const r = await integrationApi.test(service); r.ok ? toast.success(r.note || 'OK') : toast.error(r.error?.message || 'Failed'); reload(); }
    catch (e) { toast.error(e.message); } finally { setBusy(''); }
  }
  const pct = data ? Math.min(100, Math.round((data.budget.usedToday / Math.max(1, data.budget.dailyLimit)) * 100)) : 0;
  return (
    <div>
      <PageHeader title={t('integrations.title')} subtitle={t('integrations.subtitle')} />
      {loading && <SkeletonList n={4} />}
      {error && <ErrorBox error={error} onRetry={reload} />}
      {data && (
        <>
          <Card className="mb-3">
            <p className="text-sm"><span className="text-slate-500">{t('integrations.mode')}:</span> <Badge tone={data.mode === 'AWS' ? 'teal' : 'amber'}>{data.mode}</Badge> {data.region && <span className="text-xs text-slate-500">· {data.region}</span>}</p>
            <p className="text-xs text-slate-600 mt-2">{t('integrations.note')}</p>
          </Card>
          <div className="space-y-2">
            {data.services.map((s) => (
              <Card key={s.service} className="flex flex-wrap items-center gap-3" data-testid={`integration-${s.service}`}>
                <Plug size={18} className="text-brand-600" aria-hidden="true" />
                <div className="flex-1 min-w-48">
                  <p className="font-semibold text-ink-900">{t(`integrations.services.${s.service}`)}</p>
                  <p className="text-xs text-slate-500">{s.provider}{s.modelId ? ` · ${s.modelId}` : ''}{s.voice ? ` · ${s.voice}/${s.engine}` : ''}</p>
                  {s.verification && <p className="text-xs text-slate-500">{t('integrations.lastCheck')}: {fmtDateTime(s.verification.at)}{s.verification.ok ? '' : ` · ${s.verification.error?.kind}`}</p>}
                </div>
                <Badge tone={TONE[s.status]}>{t(`integrations.status.${s.status}`)}</Badge>
                {can('integration.manage') && <Button size="sm" variant="secondary" loading={busy === s.service} onClick={() => test(s.service)}>{busy === s.service ? t('integrations.testing') : t('integrations.test')}</Button>}
              </Card>
            ))}
          </div>
          <Card className="mt-3">
            <p className="text-sm font-semibold text-ink-900">{t('integrations.budget')}: {data.budget.usedToday} / {data.budget.dailyLimit}</p>
            <div className="h-2 rounded-full bg-white/70 mt-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="h-2 rounded-full bg-brand-500" style={{ width: `${pct}%` }} /></div>
          </Card>
          {data.issues.length > 0 && (
            <Card className="mt-3 !border-2 !border-amber-300" role="alert">
              <p className="font-semibold text-amber-900 mb-1">{t('integrations.issues')}</p>
              <ul className="text-sm text-amber-900 list-disc ml-5">{data.issues.map((i) => <li key={i.code}>{i.message}</li>)}</ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

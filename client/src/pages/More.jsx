import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShoppingBag, Receipt, BarChart3, Users, Settings, LogOut, UserCog, ShieldCheck, Bot, BellRing, Plug } from 'lucide-react';
import { Card, PageHeader } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';

export default function More() {
  const { t } = useTranslation();
  const { logout, can } = useAuth();
  const items = [['/sales', ShoppingBag, 'sales'], ['/expenses', Receipt, 'expenses'], ['/customers', Users, 'customers'], ['/reports', BarChart3, 'reports'], ['/settings', Settings, 'settings']].filter(([to]) => (to !== '/expenses' || can('expense.read')) && (to !== '/reports' || can('report.read')));
  const extra = [['/advisor', Bot, 'AI Advisor'], ['/alerts', BellRing, 'Alerts'], ...(can('member.list') ? [['/team', UserCog, 'Team']] : []), ['/safety', ShieldCheck, 'Safety'], ...(can('integration.read') ? [['/integrations', Plug, 'Integrations']] : [])];
  return (
    <div>
      <PageHeader title={t('nav.more')} />
      <div className="grid grid-cols-2 gap-3">
        {items.map(([to, I, k]) => <Link key={to} to={to}><Card className="flex flex-col items-center gap-2 py-6 hover:border-brand-500"><I size={28} className="text-brand-600" aria-hidden="true" /><span className="font-semibold">{t(`nav.${k}`)}</span></Card></Link>)}
        {extra.map(([to, I, label]) => <Link key={to} to={to}><Card className="flex flex-col items-center gap-2 py-6 hover:border-brand-500"><I size={28} className="text-brand-600" aria-hidden="true" /><span className="font-semibold">{label}</span></Card></Link>)}
        <button onClick={logout} className="text-left"><Card className="flex flex-col items-center gap-2 py-6 hover:border-red-400"><LogOut size={28} className="text-red-600" aria-hidden="true" /><span className="font-semibold">{t('common.logout')}</span></Card></button>
      </div>
    </div>
  );
}

import { NavLink, Outlet, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LayoutDashboard, ShoppingBag, Receipt, HandCoins, Boxes, BarChart3, Users, Settings, Menu, WifiOff, Download, X, Mic, BellRing } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { securityApi, notifApi } from '../services/api.js';
import { useInstallPrompt } from '../hooks/useInstallPrompt.js';
import { Button } from '../components/ui.jsx';
import Orb from '../components/Orb.jsx';

const NAV = [
  { to: '/', icon: LayoutDashboard, key: 'dashboard', end: true },
  { to: '/voice', icon: Mic, key: 'voice', perm: 'voice.use' },
  { to: '/sales', icon: ShoppingBag, key: 'sales' },
  { to: '/expenses', icon: Receipt, key: 'expenses', perm: 'expense.read' },
  { to: '/udhaar', icon: HandCoins, key: 'udhaar' },
  { to: '/inventory', icon: Boxes, key: 'inventory' },
  { to: '/reports', icon: BarChart3, key: 'reports', perm: 'report.read' },
  { to: '/customers', icon: Users, key: 'customers' },
  { to: '/settings', icon: Settings, key: 'settings' },
];

function useOnline() {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const u = () => setOn(true); const d = () => setOn(false);
    window.addEventListener('online', u); window.addEventListener('offline', d);
    return () => { window.removeEventListener('online', u); window.removeEventListener('offline', d); };
  }, []);
  return on;
}

export default function AppLayout() {
  const { t } = useTranslation();
  const { business, user, can } = useAuth();
  const online = useOnline();
  const nav = NAV.filter((n) => !n.perm || can(n.perm));
  const [sec, setSec] = useState(null);
  useEffect(() => {
    const load = () => securityApi.status().then(setSec).catch(() => {});
    load();
    window.addEventListener('sarathi:writes-disabled', load);
    const id = setInterval(load, 60_000);
    return () => { window.removeEventListener('sarathi:writes-disabled', load); clearInterval(id); };
  }, []);
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    const load = () => notifApi.unread().then((r) => setUnread(r.count)).catch(() => {});
    load();
    window.addEventListener('sarathi:notifications-changed', load);
    const id = setInterval(load, 60_000);
    return () => { window.removeEventListener('sarathi:notifications-changed', load); clearInterval(id); };
  }, []);
  const blocked = sec && (!sec.writesEnabled || !sec.systemWritesEnabled || sec.status !== 'ACTIVE');
  const install = useInstallPrompt();
  // desktop top-bar links: icon only below xl, icon + label from xl up
  const link = ({ isActive }) => `flex items-center gap-2 px-3 xl:px-4 min-h-11 rounded-full font-semibold whitespace-nowrap transition ${isActive ? 'btn-brand text-white' : 'text-ink-800 hover:bg-white/80'}`;
  const tab = ({ isActive }) => `flex flex-col items-center justify-center gap-0.5 min-h-14 flex-1 text-[11px] font-semibold ${isActive ? 'text-brand-600' : 'text-slate-500'}`;

  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[80] focus:bg-white focus:p-3 focus:rounded-lg">Skip to content</a>

      {/* desktop / tablet: horizontal top navigation */}
      <header className="hidden md:block sticky top-0 z-30 px-4 pt-4">
        <div className="glass-strong rounded-full max-w-7xl mx-auto px-4 py-2 flex items-center gap-4">
          <Link to="/" className="flex items-center gap-3 shrink-0 pr-2">
            <Orb size={40} />
            <span className="leading-tight"><span className="block font-bold text-ink-900">SARATHI Voice</span><span className="block text-xs text-slate-500 truncate max-w-40">{business?.name}</span></span>
          </Link>
          <nav aria-label="Main navigation" className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar">
            {nav.map(({ to, icon: I, key, end }) => (
              <NavLink key={to} to={to} end={end} title={t(`nav.${key}`)} aria-label={t(`nav.${key}`)} className={link}>
                <I size={20} aria-hidden="true" /><span className="hidden xl:inline">{t(`nav.${key}`)}</span>
              </NavLink>
            ))}
          </nav>
          <Link to="/alerts" aria-label={`${t('notifications.open')}${unread ? ` (${unread})` : ''}`} data-testid="alerts-bell" className="relative shrink-0 min-h-11 min-w-11 inline-flex items-center justify-center rounded-full hover:bg-white/60 text-ink-900">
            <BellRing size={20} aria-hidden="true" />{unread > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-[11px] font-bold flex items-center justify-center">{unread > 9 ? '9+' : unread}</span>}
          </Link>
        </div>
      </header>

      <div className="min-w-0">
        {blocked && <div role="alert" data-testid="writes-disabled-banner" className="bg-red-600 text-white text-sm font-semibold px-4 py-2 md:rounded-full md:mx-4 md:mt-3">Abhi entries band hain{sec.status !== 'ACTIVE' ? ' (account delete ke liye pending)' : !sec.systemWritesEnabled ? ' (system maintenance)' : ' (kill switch)'}. Dekhna chalu hai, par kuch save nahi hoga.</div>}
        {user?.mustChangePassword && <div role="alert" className="bg-amber-400 text-ink-900 text-sm font-semibold px-4 py-2 md:rounded-full md:mx-4 md:mt-3">Aapka password temporary hai. <Link className="underline" to="/settings">Settings mein ise badlein.</Link></div>}
        {user?.role === 'VIEWER' && <div role="status" className="glass-strong text-ink-900 text-sm px-4 py-2 md:rounded-full md:mx-4 md:mt-3">Aap sirf dekh sakte hain (Viewer role).</div>}
        {!online && <div role="alert" className="bg-amber-400 text-ink-900 text-sm font-semibold px-4 py-2 md:rounded-full md:mx-4 md:mt-3 flex items-center gap-2"><WifiOff size={16} aria-hidden="true" />Internet nahi hai — financial entries tab tak save nahi hongi jab tak connection wapas nahi aata.</div>}
        {install.canInstall && (
          <div className="glass-strong text-ink-900 text-sm px-4 py-2 md:rounded-full md:mx-4 md:mt-3 flex items-center gap-3">
            <Download size={16} aria-hidden="true" /><span className="flex-1">SARATHI ko Home Screen par add karein (Add to Home Screen)</span>
            <Button size="sm" onClick={install.install}>Install</Button>
            <button aria-label="Dismiss" onClick={install.dismiss}><X size={18} /></button>
          </div>
        )}
        <header className="md:hidden px-4 pt-4 flex items-center gap-3">
          <Orb size={40} /><div className="min-w-0"><p className="font-bold text-ink-900 leading-tight">SARATHI Voice</p><p className="text-xs text-slate-500 truncate">{business?.name}</p></div>
          <span className="flex-1" />
          <Link to="/alerts" aria-label={`${t('notifications.open')}${unread ? ` (${unread})` : ''}`} data-testid="alerts-bell" className="relative shrink-0 min-h-11 min-w-11 inline-flex items-center justify-center rounded-full hover:bg-white/60 text-ink-900">
            <BellRing size={20} aria-hidden="true" />{unread > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-[11px] font-bold flex items-center justify-center">{unread > 9 ? '9+' : unread}</span>}
          </Link>
        </header>
        <main id="main" className="p-4 md:p-6 pb-32 md:pb-8 max-w-7xl mx-auto"><Outlet /></main>
      </div>

      {/* mobile: floating bottom navigation with the orb as the centre mic (unchanged) */}
      <nav className="md:hidden fixed bottom-3 inset-x-3 z-40 glass-strong rounded-[2rem] flex items-end px-1" aria-label="Main navigation" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
        <NavLink to="/" end className={tab}><LayoutDashboard size={22} aria-hidden="true" />{t('nav.dashboard')}</NavLink>
        <NavLink to="/udhaar" className={tab}><HandCoins size={22} aria-hidden="true" />{t('nav.udhaar')}</NavLink>
        <NavLink to="/voice" aria-label={t('nav.voice')} className="flex-1 flex justify-center"><span className="-mt-8 rounded-full bg-white/70 p-1.5 shadow-lg"><Orb size={64} /></span></NavLink>
        <NavLink to="/inventory" className={tab}><Boxes size={22} aria-hidden="true" />{t('nav.inventory')}</NavLink>
        <NavLink to="/more" className={tab}><Menu size={22} aria-hidden="true" />{t('nav.more')}</NavLink>
      </nav>
    </div>
  );
}
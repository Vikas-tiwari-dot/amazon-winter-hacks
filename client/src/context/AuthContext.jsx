import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { authApi, bizApi, tokens } from '../services/api.js';
import { setUiLanguage } from '../i18n/index.js';
import { can as canRole } from '../utils/permissions.js';

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

export const SETTINGS_DEFAULTS = {
  confirmThreshold: 10000, lowStockDefault: 10, language: 'hinglish', uiLanguage: 'hinglish', speechRate: 1, spokenReplies: true, handsFree: false, voiceName: null, reminderTemplate: '',
};

export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: Boolean(tokens.get()), user: null, business: null, settings: SETTINGS_DEFAULTS });
  const navigate = useNavigate();

  const load = useCallback(async () => {
    const [me, settings] = await Promise.all([authApi.me(), bizApi.settings()]);
    setUiLanguage(settings.uiLanguage);
    setState({ loading: false, user: me.user, business: me.business, settings: { ...SETTINGS_DEFAULTS, ...settings } });
  }, []);

  useEffect(() => {
    if (tokens.get()) load().catch(() => { tokens.clear(); setState((s) => ({ ...s, loading: false })); });
  }, [load]);

  useEffect(() => {
    const onExpired = () => {
      setState({ loading: false, user: null, business: null, settings: SETTINGS_DEFAULTS });
      sessionStorage.setItem('sarathi.returnTo', window.location.pathname);
      navigate('/login?expired=1', { replace: true });
    };
    window.addEventListener('sarathi:session-expired', onExpired);
    return () => window.removeEventListener('sarathi:session-expired', onExpired);
  }, [navigate]);

  const value = useMemo(() => ({
    ...state,
    role: state.user?.role || null,
    can: (code) => canRole(state.user?.role, code),
    async login(body) { tokens.set(await authApi.login(body)); await load(); },
    async register(body) { tokens.set(await authApi.register(body)); await load(); },
    async logout() { const t = tokens.get(); tokens.clear(); try { await authApi.logout(t?.refreshToken); } catch { /* already logged out */ } setState({ loading: false, user: null, business: null, settings: SETTINGS_DEFAULTS }); navigate('/login'); },
    async saveSettings(patch) { const s = await bizApi.saveSettings(patch); if (patch.uiLanguage) setUiLanguage(patch.uiLanguage); setState((x) => ({ ...x, settings: { ...SETTINGS_DEFAULTS, ...s } })); return s; },
    async refreshBusiness() { const b = await bizApi.get(); setState((x) => ({ ...x, business: b })); return b; },
    reload: load,
  }), [state, load, navigate]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

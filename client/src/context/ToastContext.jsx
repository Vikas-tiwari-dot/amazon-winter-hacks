import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

const Ctx = createContext(null);
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((text, kind = 'info') => {
    const id = crypto.randomUUID();
    setItems((s) => [...s.slice(-2), { id, text, kind }]);
    setTimeout(() => setItems((s) => s.filter((i) => i.id !== id)), kind === 'error' ? 7000 : 4000);
  }, []);
  const api = useMemo(() => ({ success: (t) => push(t, 'success'), error: (t) => push(t, 'error'), info: (t) => push(t, 'info') }), [push]);
  const Icon = { success: CheckCircle2, error: AlertTriangle, info: Info };
  const tone = { success: 'bg-emerald-600', error: 'bg-red-600', info: 'bg-ink-700' };
  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="fixed z-[70] left-0 right-0 top-3 flex flex-col items-center gap-2 px-3 pointer-events-none" role="status" aria-live="polite">
        {items.map((i) => {
          const I = Icon[i.kind];
          return (
            <div key={i.id} className={`${tone[i.kind]} text-white rounded-xl shadow-lg px-4 py-3 flex items-start gap-3 max-w-md w-full pointer-events-auto`}>
              <I size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
              <p className="flex-1 text-sm">{i.text}</p>
              <button aria-label="Close" onClick={() => setItems((s) => s.filter((x) => x.id !== i.id))}><X size={16} /></button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}

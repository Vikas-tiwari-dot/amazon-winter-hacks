import { useCallback, useEffect, useRef, useState } from 'react';

// Tiny data-loading hook: { data, error, loading, reload }. Re-runs when deps change.
export function useAsync(fn, deps = []) {
  const [s, setS] = useState({ data: null, error: null, loading: true });
  const alive = useRef(true);
  const run = useCallback(async () => {
    setS((x) => ({ ...x, loading: true, error: null }));
    try {
      const data = await fn();
      if (alive.current) setS({ data, error: null, loading: false });
    } catch (error) {
      if (alive.current) setS((x) => ({ ...x, error, loading: false }));
    }
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { alive.current = true; run(); return () => { alive.current = false; }; }, [run]);
  return { ...s, reload: run };
}

export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

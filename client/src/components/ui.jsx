import { useEffect, useId, useRef } from 'react';
import { Loader2, X, AlertTriangle, Inbox } from 'lucide-react';

const cx = (...a) => a.filter(Boolean).join(' ');

export function Button({ variant = 'primary', size = 'md', loading, className, children, ...p }) {
  const v = {
    primary: 'btn-brand text-white hover:brightness-110 active:brightness-95',
    secondary: 'glass text-ink-900 hover:bg-white/90',
    danger: 'bg-red-600 text-white hover:bg-red-700 shadow-[0_8px_20px_rgba(220,38,38,.25)]',
    ghost: 'text-ink-700 hover:bg-white/70',
    navy: 'bg-ink-900 text-white hover:bg-ink-800',
  }[variant];
  const s = { sm: 'min-h-10 px-3 text-sm', md: 'min-h-12 px-4 text-base', lg: 'min-h-14 px-6 text-lg' }[size]; // lg = 56px primary touch target
  return (
    <button {...p} disabled={p.disabled || loading} className={cx('inline-flex items-center justify-center gap-2 rounded-full font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed', v, s, className)}>
      {loading && <Loader2 className="animate-spin" size={18} aria-hidden="true" />}
      {children}
    </button>
  );
}

export const Card = ({ className, children, ...p }) => <section {...p} className={cx('glass rounded-3xl p-4', className)}>{children}</section>;

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
      <div>
        <h1 className="text-2xl font-bold text-ink-900">{title}</h1>
        {subtitle && <p className="text-slate-600 text-sm mt-1">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

export function Field({ label, hint, error, children }) {
  const id = useId();
  return (
    <div className="mb-3">
      <label htmlFor={id} className="block text-sm font-semibold text-slate-700 mb-1">{label}</label>
      {typeof children === 'function' ? children(id) : children}
      {hint && !error && <p className="text-xs text-slate-500 mt-1">{hint}</p>}
      {error && <p className="text-xs text-red-600 mt-1" role="alert">{error}</p>}
    </div>
  );
}
const inputCls = 'w-full min-h-12 rounded-2xl border border-white/90 bg-white/75 px-4 text-base shadow-inner focus:border-brand-600 focus:bg-white';
export const Input = ({ id, className, ...p }) => <input id={id} {...p} className={cx(inputCls, className)} />;
export const Select = ({ id, className, children, ...p }) => <select id={id} {...p} className={cx(inputCls, className)}>{children}</select>;
export const Textarea = ({ id, className, ...p }) => <textarea id={id} rows={3} {...p} className={cx(inputCls, 'py-2', className)} />;

export function Modal({ open, onClose, title, children, footer }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.activeElement;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector('input,select,textarea,button')?.focus();
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className="glass-strong w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-[2rem] sm:rounded-[2rem] shadow-2xl">
        <div className="flex items-center justify-between p-4 border-b border-white/70 sticky top-0 bg-white/70 backdrop-blur">
          <h2 className="text-lg font-bold text-ink-900">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="p-2 rounded-lg hover:bg-slate-100"><X size={20} /></button>
        </div>
        <div className="p-4">{children}</div>
        {footer && <div className="p-4 border-t border-white/70 flex flex-wrap gap-2 justify-end safe-bottom">{footer}</div>}
      </div>
    </div>
  );
}

// Destructive actions always go through this dialog.
export function ConfirmDialog({ open, title, body, confirmLabel = 'Confirm', danger, loading, onConfirm, onClose }) {
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>{confirmLabel}</Button>
    </>}>
      <p className="text-slate-700">{body}</p>
    </Modal>
  );
}

export const Skeleton = ({ className }) => <div aria-hidden="true" className={cx('skeleton rounded-xl h-6', className)} />;
export const SkeletonCards = ({ n = 4 }) => <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" role="status" aria-label="Loading">{Array.from({ length: n }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>;
export const SkeletonList = ({ n = 5 }) => <div className="space-y-2" role="status" aria-label="Loading">{Array.from({ length: n }, (_, i) => <Skeleton key={i} className="h-16" />)}</div>;

export function EmptyState({ icon: Icon = Inbox, title, body, action }) {
  return (
    <div className="text-center py-10 px-4">
      <div className="mx-auto w-16 h-16 rounded-full bg-white/80 flex items-center justify-center mb-3"><Icon size={28} className="text-slate-500" aria-hidden="true" /></div>
      <h3 className="font-semibold text-ink-900">{title}</h3>
      {body && <p className="text-slate-600 text-sm mt-1 max-w-sm mx-auto">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div role="alert" className="rounded-2xl border border-red-200 bg-red-50/90 text-red-800 p-3 flex items-start gap-3">
      <AlertTriangle size={20} className="shrink-0 mt-0.5" aria-hidden="true" />
      <div className="flex-1 text-sm">{error.message}</div>
      {onRetry && <Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button>}
    </div>
  );
}

export function Badge({ tone = 'slate', children }) {
  const t = { slate: 'bg-white/80 text-slate-700', teal: 'bg-brand-500/15 text-brand-700', red: 'bg-red-100 text-red-700', amber: 'bg-amber-100 text-amber-800', green: 'bg-emerald-100 text-emerald-700', navy: 'bg-ink-900 text-white' }[tone];
  return <span className={cx('inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap', t)}>{children}</span>;
}
export const DemoBadge = () => <Badge tone="amber">Demo data</Badge>;
export const StatusBadge = ({ status }) => <Badge tone={status === 'EXECUTED' ? 'green' : status === 'REVERSED' || status === 'REVERSAL' ? 'amber' : status === 'FAILED' || status === 'CANCELLED' ? 'red' : 'slate'}>{status}</Badge>;

export function Stat({ label, value, tone, sub }) {
  return (
    <Card className="!p-3">
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p className={cx('text-xl font-bold mt-1 break-words', tone === 'red' ? 'text-red-600' : tone === 'green' ? 'text-emerald-600' : 'text-ink-900')}>{value}</p>
      {sub && <p className="text-xs text-slate-500 mt-1">{sub}</p>}
    </Card>
  );
}

// Second confirmation for large amounts: the user types the amount again.
export function AmountReconfirm({ amount, value, onChange }) {
  return (
    <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-3 mb-3">
      <p className="text-sm font-semibold text-amber-900 mb-2">Badi rakam / Large amount: confirm karne ke liye amount dobara likhein</p>
      <Input inputMode="decimal" aria-label="Type the amount again" placeholder={`${amount}`} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between mt-3">
      <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>‹ Prev</Button>
      <span className="text-sm text-slate-600">{page} / {pages}</span>
      <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next ›</Button>
    </div>
  );
}

export const Tabs = ({ value, onChange, options }) => (
  <div role="tablist" className="inline-flex rounded-full glass p-1">
    {options.map((o) => (
      <button key={o.value} role="tab" aria-selected={value === o.value} onClick={() => onChange(o.value)} className={cx('min-h-10 px-4 rounded-full text-sm font-semibold', value === o.value ? 'btn-brand text-white' : 'text-slate-600')}>{o.label}</button>
    ))}
  </div>
);

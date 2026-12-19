import { ArrowDownLeft, ArrowUpRight, HandCoins, Undo2, Mic, Pencil, Sparkles } from 'lucide-react';
import { inr, fmtDateTime } from '../utils/format.js';
import { Badge, StatusBadge } from './ui.jsx';

const ICON = { sale: ArrowDownLeft, expense: ArrowUpRight, credit: HandCoins, repayment: ArrowDownLeft, reversal: Undo2 };

export default function TxList({ items }) {
  return (
    <ul className="divide-y divide-white/70">
      {items.map((t) => {
        const I = ICON[t.type] || ArrowDownLeft;
        const money = Number(t.amount);
        return (
          <li key={`${t.type}-${t.id}`} className="py-3 flex items-center gap-3">
            <span className="w-10 h-10 rounded-full bg-white/90 flex items-center justify-center shrink-0"><I size={18} aria-hidden="true" /></span>
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-ink-900 truncate">{t.label}</p>
              <p className="text-xs text-slate-500 flex items-center gap-1 flex-wrap">
                {fmtDateTime(t.date)}
                {t.source === 'VOICE' ? <Mic size={12} aria-label="voice" /> : t.source === 'SYSTEM' ? <Sparkles size={12} aria-label="demo" /> : <Pencil size={12} aria-label="manual" />}
                {t.isDemo && <Badge tone="amber">Demo</Badge>}
              </p>
            </div>
            <div className="text-right">
              <p className={`font-bold ${money < 0 || t.type === 'expense' ? 'text-red-600' : 'text-emerald-600'}`}>{inr(Math.abs(money))}</p>
              <StatusBadge status={t.status} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

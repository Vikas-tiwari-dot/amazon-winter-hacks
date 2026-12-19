// Field-level filtering: roles without report.read (STAFF, VIEWER) must not receive profit/expense figures.
import { can } from '../gateway/permissions.js';
import { inr } from '../utils/money.js';

export function redactDashboard(role, data, lang = 'hinglish') {
  if (can(role, 'report.read')) return data;
  // eslint-disable-next-line no-unused-vars
  const { expenses, estimatedProfit, expenseCount, ...today } = data.today;
  const sayings = { hi: `आज की बिक्री ${inr(today.sales)}.`, en: `Today's sales are ${inr(today.sales)}.`, hinglish: `Aaj ki bikri ${inr(today.sales)}.` };
  return {
    ...data,
    today: { ...today, transactionCount: Math.max(0, (today.transactionCount || 0) - (expenseCount || 0)) },
    series: (data.series || []).map(({ date, sales }) => ({ date, sales })),
    recent: (data.recent || []).filter((r) => r.type !== 'expense'),
    profitNote: undefined,
    speech: sayings[lang] || sayings.hinglish,
  };
}

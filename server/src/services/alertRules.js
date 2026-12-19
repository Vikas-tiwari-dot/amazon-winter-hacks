// PURE alert rules (no database): which alert types are due, and the notification candidates built from plain data.
// Kept separate from alerts.js so it can be unit-tested without a database.
import { rupees } from './advisor/core.js';
import { istYmd, istStartOfWeek } from '../utils/time.js';

export const hourBucket = (d) => new Date(d).toISOString().slice(0, 13); // 2026-12-09T14 (UTC hour)
const IST_MS = 5.5 * 3600_000;
export const istHour = (now) => new Date(now.getTime() + IST_MS).getUTCHours();
export const istDow = (now) => new Date(now.getTime() + IST_MS).getUTCDay(); // 0 = Sunday
export const weekKey = (now) => istYmd(istStartOfWeek(now));

// Which alert types are due at `now`. Safe to run every hour: dedupe keys make repeats no-ops.
export function dueTypes(now, settings, { force = false } = {}) {
  const due = [];
  if (settings.alertLowStock) due.push('low_stock');
  if (settings.alertOverdue) due.push('overdue');
  if (settings.alertUnusualExpense) due.push('unusual_expense');
  const atSummaryHour = force || istHour(now) === settings.dailySummaryHour;
  if (settings.alertDailySummary && atSummaryHour) due.push('daily_summary');
  if (settings.alertOverdue && atSummaryHour && (force || istDow(now) === 0)) due.push('udhaar_reminder', 'weekly_summary');
  return due;
}

const tr = (l) => (l === 'en' || l === 'hi' ? l : 'hinglish');
const listNames = (xs, f) => xs.slice(0, 3).map(f).join(', ');
// data: { lowStock:[{id,name,quantity,unit}], overdue:[{id,name,outstanding,daysOverdue}], unusual:[{category,amount,baseline}],
//         today:{sales,expenses,estimatedProfit,salesCount}, week:{...same}, outstanding:{total,customers}, top:[{name,outstanding}] }
export function buildAlertCandidates({ now, language, due, data }) {
  const l = tr(language); const ymd = istYmd(now); const wk = weekKey(now); const out = [];
  const add = (type, severity, permission, dedupeKey, title, body, payload) => out.push({ type, severity, permission, dedupeKey, title, body, data: payload ?? null });
  if (due.includes('low_stock')) for (const p of data.lowStock || []) {
    add('low_stock', 'WARN', 'inventory.read', `low_stock:${p.id}:${wk}`,
      { hinglish: 'Stock kam hai', hi: 'स्टॉक कम है', en: 'Low stock' }[l],
      { hinglish: `${p.name}: sirf ${p.quantity} ${p.unit} bacha hai. Jaldi mangwa lein.`, hi: `${p.name}: सिर्फ़ ${p.quantity} ${p.unit} बचा है। जल्दी मंगवा लें।`, en: `${p.name}: only ${p.quantity} ${p.unit} left. Consider reordering.` }[l], { productId: p.id });
  }
  if (due.includes('overdue')) for (const c of data.overdue || []) {
    add('overdue', 'WARN', 'customer.read', `overdue:${c.id}:${wk}`,
      { hinglish: 'Payment overdue', hi: 'पेमेंट ओवरड्यू', en: 'Payment overdue' }[l],
      { hinglish: `${c.name} ka ${rupees(c.outstanding)} ${c.daysOverdue} din se baaki hai.`, hi: `${c.name} का ${rupees(c.outstanding)} ${c.daysOverdue} दिन से बाकी है।`, en: `${c.name} owes ${rupees(c.outstanding)}, overdue by ${c.daysOverdue} days.` }[l], { customerId: c.id });
  }
  if (due.includes('unusual_expense')) for (const u of data.unusual || []) {
    add('unusual_expense', 'WARN', 'expense.read', `unusual_expense:${u.category}:${ymd}`,
      { hinglish: 'Kharcha normal se zyada', hi: 'खर्चा सामान्य से ज़्यादा', en: 'Unusual expense' }[l],
      { hinglish: `${u.category} par aaj ${rupees(u.amount)} kharch hua (normal ~${rupees(u.baseline)}).`, hi: `${u.category} पर आज ${rupees(u.amount)} खर्च हुआ (सामान्य ~${rupees(u.baseline)})।`, en: `Spent ${rupees(u.amount)} on ${u.category} today (usually ~${rupees(u.baseline)}).` }[l], { category: u.category });
  }
  if (due.includes('daily_summary') && data.today) {
    const t = data.today;
    add('daily_summary', 'INFO', 'report.read', `daily_summary:${ymd}`,
      { hinglish: 'Aaj ka hisaab', hi: 'आज का हिसाब', en: "Today's summary" }[l],
      { hinglish: `Sale ${rupees(t.sales)} (${t.salesCount} entries), kharcha ${rupees(t.expenses)}, estimated profit ${rupees(t.estimatedProfit)}.`, hi: `बिक्री ${rupees(t.sales)} (${t.salesCount} एंट्री), खर्चा ${rupees(t.expenses)}, अनुमानित मुनाफ़ा ${rupees(t.estimatedProfit)}।`, en: `Sales ${rupees(t.sales)} (${t.salesCount} entries), expenses ${rupees(t.expenses)}, estimated profit ${rupees(t.estimatedProfit)}.` }[l], { date: ymd });
  }
  if (due.includes('udhaar_reminder') && data.outstanding?.customers) {
    const o = data.outstanding; const top = data.top || [];
    add('udhaar_reminder', 'INFO', 'customer.read', `udhaar_reminder:${wk}`,
      { hinglish: 'Udhaar yaad dilayein', hi: 'उधार याद दिलाएँ', en: 'Udhaar reminder' }[l],
      { hinglish: `Kul ${rupees(o.total)} baaki hai (${o.customers} customers). Sabse zyada: ${listNames(top, (c) => `${c.name} ${rupees(c.outstanding)}`)}.`, hi: `कुल ${rupees(o.total)} बाकी है (${o.customers} ग्राहक)। सबसे ज़्यादा: ${listNames(top, (c) => `${c.name} ${rupees(c.outstanding)}`)}।`, en: `${rupees(o.total)} is outstanding from ${o.customers} customers. Highest: ${listNames(top, (c) => `${c.name} ${rupees(c.outstanding)}`)}.` }[l], { week: wk });
  }
  if (due.includes('weekly_summary') && data.week) {
    const w = data.week;
    add('weekly_summary', 'INFO', 'report.read', `weekly_summary:${wk}`,
      { hinglish: 'Is hafte ka hisaab', hi: 'इस हफ़्ते का हिसाब', en: 'Weekly summary' }[l],
      { hinglish: `Is hafte sale ${rupees(w.sales)}, kharcha ${rupees(w.expenses)}, estimated profit ${rupees(w.estimatedProfit)}.`, hi: `इस हफ़्ते बिक्री ${rupees(w.sales)}, खर्चा ${rupees(w.expenses)}, अनुमानित मुनाफ़ा ${rupees(w.estimatedProfit)}।`, en: `This week: sales ${rupees(w.sales)}, expenses ${rupees(w.expenses)}, estimated profit ${rupees(w.estimatedProfit)}.` }[l], { week: wk });
  }
  return out;
}


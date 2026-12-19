import PDFDocument from 'pdfkit';
import { prisma } from '../config/prisma.js';
import { fmtDate } from '../utils/time.js';

// CSV injection guard: cells starting with = + - @ are prefixed with a quote.
const cell = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
export const toCsv = (header, rows) => [header, ...rows].map((r) => r.map(cell).join(',')).join('\n');

// PDF text is Latin only (the built-in PDF fonts have no Devanagari or the rupee sign), so we write "Rs.".
const rs = (v) => `Rs. ${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Number(v))}`;

export function streamPdf(res, filename, { title, subtitle, blocks }) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  const doc = new PDFDocument({ margin: 40, size: 'A4' });
  doc.pipe(res);
  doc.fontSize(18).text(title);
  if (subtitle) doc.moveDown(0.2).fontSize(10).fillColor('#555').text(subtitle).fillColor('#000');
  for (const b of blocks) {
    doc.moveDown(0.8).fontSize(12).text(b.heading, { underline: true }).moveDown(0.3).fontSize(10);
    for (const line of b.lines) doc.text(line);
  }
  doc.end();
}

export function reportCsv(report) {
  const rows = report.series.map((d) => [d.date, d.sales, d.expenses, d.sales - d.expenses]);
  return toCsv(['date', 'sales', 'expenses', 'estimated_profit'], rows) +
    `\n\n${toCsv(['metric', 'value'], [
      ['total_sales', report.totals.sales], ['total_expenses', report.totals.expenses],
      ['estimated_profit', report.totals.estimatedProfit], ['repayments_received', report.totals.repayments],
      ['credit_given', report.totals.creditGiven], ['outstanding_udhaar_now', report.outstandingNow],
    ])}\n\n${toCsv(['expense_category', 'amount'], report.expenseByCategory.map((c) => [c.category, c.amount]))}`;
}

export function reportPdf(res, report, shop) {
  const t = report.totals;
  streamPdf(res, 'sarathi-report.pdf', {
    title: `${shop} - Business Report`,
    subtitle: `${fmtDate(report.range.from)} to ${fmtDate(new Date(new Date(report.range.to).getTime() - 1))}`,
    blocks: [
      { heading: 'Summary', lines: [
        `Total sales: ${rs(t.sales)}`, `Total expenses: ${rs(t.expenses)}`, `Estimated profit: ${rs(t.estimatedProfit)}`,
        `Repayments received: ${rs(t.repayments)}`, `Credit given: ${rs(t.creditGiven)}`, `Outstanding udhaar now: ${rs(report.outstandingNow)}`,
        report.profitNote ] },
      { heading: 'Payment mode split', lines: report.paymentSplit.map((p) => `${p.mode}: ${rs(p.amount)}`) },
      { heading: 'Expenses by category', lines: report.expenseByCategory.map((c) => `${c.category}: ${rs(c.amount)}`) },
      { heading: 'Top products', lines: report.topProducts.map((p) => `${p.name}: ${rs(p.amount)} (${p.quantity} ${p.unit || ''})`) },
      { heading: 'Daily', lines: report.series.map((d) => `${d.date}  sales ${rs(d.sales)}  expenses ${rs(d.expenses)}`) },
    ],
  });
}

export const ledgerCsv = (l) =>
  toCsv(['date', 'type', 'amount', 'running_balance', 'note', 'source', 'status'],
    l.rows.map((r) => [fmtDate(r.date), r.kind, r.amount, r.balance, r.note, r.source, r.status]));

export function ledgerPdf(res, l, shop) {
  streamPdf(res, `khata-${l.customer.name.replace(/[^a-z0-9]/gi, '_')}.pdf`, {
    title: `${shop} - Khata: ${l.customer.name}`,
    subtitle: l.customer.phone || '',
    blocks: [
      { heading: 'Summary', lines: [`Total credit: ${rs(l.summary.totalCredit)}`, `Total repaid: ${rs(l.summary.totalRepayment)}`, `Outstanding: ${rs(l.summary.outstanding)}`] },
      { heading: 'Entries', lines: l.rows.map((r) => `${fmtDate(r.date)}  ${r.kind}  ${rs(r.amount)}  balance ${rs(r.balance)}  ${r.note || ''}${r.reversed ? ' (undone)' : ''}`) },
    ],
  });
}

// Full JSON backup of the business (never includes password hashes or tokens).
export async function exportAll(businessId) {
  const where = { businessId };
  const [business, customers, products, sales, expenses, creditTxs, stockMovements, categories, auditLogs] = await Promise.all([
    prisma.business.findUnique({ where: { id: businessId } }),
    prisma.customer.findMany({ where }), prisma.product.findMany({ where }), prisma.sale.findMany({ where }),
    prisma.expense.findMany({ where }), prisma.creditTransaction.findMany({ where }), prisma.stockMovement.findMany({ where }),
    prisma.category.findMany({ where }), prisma.auditLog.findMany({ where }),
  ]);
  return { exportedAt: new Date().toISOString(), business, customers, products, sales, expenses, creditTxs, stockMovements, categories, auditLogs };
}

// Loaded lazily (React.lazy) so Recharts is not part of the initial bundle.
import { BarChart, Bar, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer, CartesianGrid, PieChart, Pie, Cell } from 'recharts';
import { inr } from '../utils/format.js';

const COLORS = ['#c026d3', '#06b6d4', '#f59e0b', '#ef4444', '#8b5cf6', '#64748b', '#10b981'];
const short = (d) => d.slice(5).replace('-', '/');

export function SalesExpenseChart({ series }) {
  return (
    <div role="img" aria-label="Sales versus expenses chart" style={{ width: '100%', height: 240 }}>
      <ResponsiveContainer>
        <BarChart data={series.map((s) => ({ ...s, day: short(s.date) }))} margin={{ left: -10, right: 4, top: 8 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="day" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => inr(v, { symbol: false })} width={56} />
          <Tooltip formatter={(v) => inr(v)} />
          <Legend />
          <Bar dataKey="sales" name="Sales" fill="#c026d3" radius={[4, 4, 0, 0]} />
          <Bar dataKey="expenses" name="Expenses" fill="#22d3ee" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function PieBreakdown({ data, nameKey, label }) {
  return (
    <div role="img" aria-label={label} style={{ width: '100%', height: 220 }}>
      <ResponsiveContainer>
        <PieChart>
          <Pie data={data} dataKey="amount" nameKey={nameKey} outerRadius={80} label={(e) => e[nameKey]}>
            {data.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
          </Pie>
          <Tooltip formatter={(v) => inr(v)} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

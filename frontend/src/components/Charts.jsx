import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { cbm, int, pct, pct0, shortDate } from '../format.js';

export const C = {
  capacity: '#ffe0b2',
  actual: '#ff9800',
  commit: '#c25e00',
  sellable: '#475569',
  line: '#f57c00',
  grid: '#f0f0f0',
  axis: '#6b7280',
};

/** X-axis label that wraps long warehouse names onto several lines. */
function WrapTick({ x, y, payload, maxChars = 16 }) {
  const words = String(payload.value).split(' ');
  const lines = [];
  for (const w of words) {
    const last = lines[lines.length - 1];
    if (last && (last + ' ' + w).length <= maxChars) lines[lines.length - 1] = `${last} ${w}`;
    else lines.push(w);
  }
  return (
    <text x={x} y={y + 12} textAnchor="middle" fontSize={11} fill="#374151">
      {lines.map((l, i) => (
        <tspan key={i} x={x} dy={i ? 13 : 0} fontWeight={i === lines.length - 1 && /%$/.test(l) ? 700 : 400}>
          {l}
        </tspan>
      ))}
    </text>
  );
}

const tooltipStyle = { borderRadius: 10, border: '1px solid #ffd8a8', boxShadow: '0 6px 20px rgba(150, 80, 0,.12)', fontSize: 12 };
const legendStyle = { fontSize: 12, paddingTop: 6 };

/**
 * Grouped bar chart per warehouse.
 * series: [{ key, name, color }]; rows carry the values under those keys.
 */
export function GroupedBars({ data, series, height = 320, wrap = 16 }) {
  const lines = Math.max(...data.map((d) => Math.ceil(String(d.label).length / wrap) + 1), 2);
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 22, right: 12, left: 4, bottom: 4 }} barCategoryGap="18%">
        <CartesianGrid vertical={false} stroke={C.grid} />
        <XAxis dataKey="label" interval={0} tick={<WrapTick maxChars={wrap} />} height={16 + lines * 13} tickLine={false} axisLine={{ stroke: '#d1d5db' }} />
        <YAxis tickFormatter={int} tick={{ fontSize: 11, fill: C.axis }} axisLine={false} tickLine={false} width={56} label={{ value: 'CBM', angle: -90, position: 'insideLeft', fontSize: 11, fill: C.axis }} />
        <Tooltip formatter={(v, n) => [`${cbm(v)} CBM`, n]} contentStyle={tooltipStyle} cursor={{ fill: 'rgba(245, 124, 0,.06)' }} />
        <Legend wrapperStyle={legendStyle} iconType="circle" />
        {series.map((s) => (
          <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} radius={[4, 4, 0, 0]} isAnimationActive={false} maxBarSize={56}>
            <LabelList dataKey={s.key} position="top" formatter={int} style={{ fontSize: 10, fill: '#374151' }} />
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export const occupancySeries = [
  { key: 'capacity', name: 'Capacity (CBM)', color: C.capacity },
  { key: 'occupied', name: 'Utilization (CBM)', color: C.actual },
  { key: 'sellable', name: 'Actual Sellable (CBM)', color: C.sellable },
];

export const toOccupancyData = (rows) =>
  rows.map((r) => ({ label: `${r.chartName} ${pct0(r.utilization)}`, capacity: r.capacity, occupied: r.commit, sellable: r.sellable }));

/** Trend line of utilization % over time. points = [[isoDate, fraction], ...] */
export function TrendChart({ points, height = 230, name = 'DC Utilization %' }) {
  if (!points || !points.length) return <div className="chart-empty">No history yet. It builds up with every upload.</div>;
  const data = points.map(([d, v]) => ({ d, v }));
  const max = Math.max(1, ...data.map((p) => p.v));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke={C.grid} />
        <XAxis dataKey="d" tickFormatter={shortDate} minTickGap={42} tick={{ fontSize: 11, fill: C.axis }} tickLine={false} axisLine={{ stroke: '#d1d5db' }} />
        <YAxis domain={[0, Math.ceil(max * 10) / 10]} tickFormatter={(v) => pct0(v)} tick={{ fontSize: 11, fill: C.axis }} axisLine={false} tickLine={false} width={44} />
        <Tooltip labelFormatter={shortDate} formatter={(v) => [pct(v), name]} contentStyle={tooltipStyle} />
        <ReferenceLine y={1} stroke="#e11d48" strokeDasharray="4 4" strokeOpacity={0.5} />
        <Line type="monotone" dataKey="v" stroke={C.line} strokeWidth={1.8} dot={false} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

import { useNavigate } from 'react-router';
import { ChartTable, Legend } from './StackedBar.tsx';

export interface DonutSlice {
  key: string;
  label: string;
  value: number;
  color: string;
  to?: string;
}

const RADIUS = 60;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * A ring of slices with the total in the middle (BRS 4 element 4). A slice opens its list;
 * the legend under it has the same links for the keyboard.
 */
export function Donut({
  slices,
  caption,
  centerLabel,
}: {
  slices: DonutSlice[];
  caption: string;
  centerLabel: string;
}) {
  const navigate = useNavigate();
  const total = slices.reduce((n, s) => n + s.value, 0);
  const arcs = slices
    .filter((s) => s.value > 0)
    .map((s) => ({ slice: s, length: total ? (s.value / total) * CIRCUMFERENCE : 0 }))
    .map((arc, index, all) => ({
      ...arc,
      offset: all.slice(0, index).reduce((n, a) => n + a.length, 0),
    }));
  return (
    <figure className="donut">
      <svg viewBox="0 0 160 160" role="img" aria-label={caption}>
        <circle cx="80" cy="80" r={RADIUS} fill="none" stroke="var(--border)" strokeWidth="22" />
        {arcs.map(({ slice: s, length, offset }) => (
          <circle
            key={s.key}
            cx="80"
            cy="80"
            r={RADIUS}
            fill="none"
            stroke={s.color}
            strokeWidth="22"
            strokeDasharray={`${length} ${CIRCUMFERENCE - length}`}
            strokeDashoffset={-offset}
            transform="rotate(-90 80 80)"
            className={s.to ? 'donut-slice' : undefined}
            onClick={s.to ? () => navigate(s.to!) : undefined}
          >
            <title>{`${s.label}: ${s.value}`}</title>
          </circle>
        ))}
        <text x="80" y="78" textAnchor="middle" className="donut-total">
          {total}
        </text>
        <text x="80" y="98" textAnchor="middle" className="donut-caption">
          {centerLabel}
        </text>
      </svg>
      <Legend entries={slices} />
      <p className="chart-summary">
        {total} {centerLabel} in total:{' '}
        {slices.map((s) => `${s.label} ${s.value}`).join(', ') || 'none'}.
      </p>
      <ChartTable
        caption={caption}
        rowHeader="Name"
        columns={[centerLabel.charAt(0).toUpperCase() + centerLabel.slice(1)]}
        rows={slices.map((s) => ({ key: s.key, label: s.label, values: [s.value] }))}
      />
    </figure>
  );
}

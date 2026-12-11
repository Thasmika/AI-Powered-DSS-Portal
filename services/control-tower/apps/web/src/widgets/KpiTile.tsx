import type { ReactNode } from 'react';
import { Link } from 'react-router';

export type Tone = 'neutral' | 'brand' | 'ok' | 'warn' | 'bad';

/** A large number with its label (BRS 5.11). With `to`, the tile opens the list behind it. */
export function KpiTile({
  label,
  value,
  hint,
  to,
  tone = 'neutral',
}: {
  label: string;
  value: string | number;
  hint?: string;
  to?: string;
  tone?: Tone;
}) {
  const body = (
    <>
      <span className="kpi-label">{label}</span>
      <span className="kpi-value">{value}</span>
      {hint && <span className="kpi-hint">{hint}</span>}
    </>
  );
  const className = `kpi-tile kpi-${tone}`;
  return to ? (
    <Link to={to} className={className}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

export function KpiRow({ children }: { children: ReactNode }) {
  return <div className="kpi-row">{children}</div>;
}

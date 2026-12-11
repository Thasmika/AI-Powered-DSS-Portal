import { Link } from 'react-router';

export interface RankedItem {
  key: string;
  label: string;
  value: number;
  hint?: string;
  to?: string;
}

/** Largest first, each with a bar for its share of the largest (assignee breakdown, top lists). */
export function RankedList({
  items,
  color = 'var(--brand)',
  emptyText,
}: {
  items: RankedItem[];
  color?: string;
  emptyText: string;
}) {
  if (items.length === 0) return <p className="field-hint">{emptyText}</p>;
  const sorted = [...items].sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  const max = Math.max(1, sorted[0].value);
  return (
    <ol className="ranked">
      {sorted.map((item) => (
        <li key={item.key}>
          <span className="ranked-label">
            {item.to ? <Link to={item.to}>{item.label}</Link> : item.label}
            {item.hint && <span className="field-hint"> {item.hint}</span>}
          </span>
          <span className="ranked-value">{item.value}</span>
          <span className="ranked-track" aria-hidden="true">
            <span
              className="ranked-fill"
              style={{ width: `${(item.value / max) * 100}%`, background: color }}
            />
          </span>
        </li>
      ))}
    </ol>
  );
}

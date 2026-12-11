import { Link } from 'react-router';

export interface BarSegment {
  key: string;
  label: string;
  value: number;
  color: string;
  to?: string;
}

export interface StackedBarItem {
  key: string;
  label: string;
  segments: BarSegment[];
  /** Where the bar's name links to. */
  to?: string;
}

/** Vertical stacked bars with a legend (BRS 4 element 3). Every segment opens its list. */
export function StackedBar({ items, caption }: { items: StackedBarItem[]; caption: string }) {
  const totals = items.map((i) => i.segments.reduce((n, s) => n + s.value, 0));
  const max = Math.max(1, ...totals);
  const legend = items[0]?.segments ?? [];
  return (
    <figure className="stacked">
      <figcaption className="visually-hidden">{caption}</figcaption>
      <div className="stacked-bars">
        {items.map((item, index) => (
          <div key={item.key} className="stacked-column">
            <span className="stacked-total">{totals[index]}</span>
            <div className="stacked-track">
              {item.segments
                .filter((s) => s.value > 0)
                .map((s) => {
                  const style = { height: `${(s.value / max) * 100}%`, background: s.color };
                  const name = `${item.label}, ${s.label}: ${s.value}`;
                  return s.to ? (
                    <Link
                      key={s.key}
                      to={s.to}
                      className="stacked-segment"
                      style={style}
                      title={name}
                      aria-label={name}
                    />
                  ) : (
                    <span key={s.key} className="stacked-segment" style={style} title={name} />
                  );
                })}
            </div>
            {item.to ? (
              <Link to={item.to} className="stacked-label">
                {item.label}
              </Link>
            ) : (
              <span className="stacked-label">{item.label}</span>
            )}
          </div>
        ))}
      </div>
      <Legend entries={legend.map((s) => ({ key: s.key, label: s.label, color: s.color }))} />
      <ChartSummary
        total={totals.reduce((n, t) => n + t, 0)}
        parts={legend.map((s, i) => ({
          label: s.label,
          value: items.reduce((n, item) => n + (item.segments[i]?.value ?? 0), 0),
        }))}
      />
      <ChartTable
        caption={caption}
        rowHeader={'Name'}
        columns={[...legend.map((s) => s.label), 'Total']}
        rows={items.map((item, index) => ({
          key: item.key,
          label: item.label,
          values: [...item.segments.map((s) => s.value), totals[index]],
        }))}
      />
    </figure>
  );
}

/** One visible sentence with the figures the chart shows. */
export function ChartSummary({
  total,
  parts,
}: {
  total: number;
  parts: { label: string; value: number }[];
}) {
  return (
    <p className="chart-summary">
      {total} in total: {parts.map((p) => `${p.value} ${p.label.toLowerCase()}`).join(', ')}.
    </p>
  );
}

/** The chart's numbers as a plain table, for keyboard, screen reader and exact reading. */
export function ChartTable({
  caption,
  rowHeader,
  columns,
  rows,
}: {
  caption: string;
  rowHeader: string;
  columns: string[];
  rows: { key: string; label: string; values: number[] }[];
}) {
  return (
    <details className="chart-table no-print">
      <summary>Show the numbers as a table</summary>
      <table className="data-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{rowHeader}</th>
            {columns.map((c) => (
              <th key={c} scope="col" className="numeric">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}</th>
              {row.values.map((v, i) => (
                <td key={columns[i]} className="numeric">
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

export function Legend({
  entries,
}: {
  entries: { key: string; label: string; color: string; value?: number; to?: string }[];
}) {
  return (
    <ul className="legend">
      {entries.map((e) => {
        const text = (
          <>
            <span className="legend-swatch" style={{ background: e.color }} aria-hidden="true" />
            {e.label}
            {e.value !== undefined && <strong> {e.value}</strong>}
          </>
        );
        return <li key={e.key}>{e.to ? <Link to={e.to}>{text}</Link> : text}</li>;
      })}
    </ul>
  );
}

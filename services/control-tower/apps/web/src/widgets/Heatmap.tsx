import { Link } from 'react-router';

/** Light to deep orange; dark text reads on the first four, white on the last. */
const HEAT_LEVELS = ['#fdebdd', '#f9cfa8', '#f2a96b', '#d96200', '#b84f00'];

export interface HeatAxis {
  key: string;
  label: string;
  title?: string;
}

/**
 * Rows by columns, each cell shaded by its count and showing the number
 * (BRS 5.6 element 4). A cell with work opens the list behind it.
 */
export function Heatmap({
  rows,
  columns,
  count,
  linkFor,
  caption,
}: {
  rows: HeatAxis[];
  columns: HeatAxis[];
  count: (rowKey: string, columnKey: string) => number;
  linkFor?: (rowKey: string, columnKey: string) => string;
  caption: string;
}) {
  const max = Math.max(1, ...rows.flatMap((r) => columns.map((c) => count(r.key, c.key))));
  const named = columns.filter((c) => c.title);
  return (
    <div className="table-scroll">
      <table className="heatmap">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <td />
            {columns.map((c) => (
              <th key={c.key} scope="col">
                {c.label}
                {c.title && <span className="visually-hidden">, {c.title}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row" title={r.title}>
                {r.label}
              </th>
              {columns.map((c) => {
                const n = count(r.key, c.key);
                const level = n
                  ? Math.min(HEAT_LEVELS.length - 1, Math.floor((n / max) * 4.999))
                  : -1;
                return (
                  <td
                    key={c.key}
                    style={
                      level >= 0
                        ? {
                            background: HEAT_LEVELS[level],
                            color: level === HEAT_LEVELS.length - 1 ? '#fff' : undefined,
                          }
                        : undefined
                    }
                  >
                    {n && linkFor ? (
                      <Link
                        to={linkFor(r.key, c.key)}
                        aria-label={`${r.label}, ${c.title ?? c.label}: ${n} open`}
                      >
                        {n}
                      </Link>
                    ) : (
                      <span className="heat-zero">{n}</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {named.length > 0 && (
        <ul className="legend heat-key" aria-hidden="true">
          {named.map((c) => (
            <li key={c.key}>{c.title}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

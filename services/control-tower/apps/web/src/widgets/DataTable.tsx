import { type ReactNode, useState } from 'react';

export interface TableColumn<T> {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  /** With a sort value, the header sorts the rows on screen. */
  sortValue?: (row: T) => string | number | null;
  numeric?: boolean;
}

/**
 * The table widget: sortable headers, a row class (for example overdue rows) and the same
 * empty and loading rows as the list pages.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  rowClass,
  loaded = true,
  emptyText,
  caption,
}: {
  columns: TableColumn<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string | number;
  rowClass?: (row: T) => string | undefined;
  loaded?: boolean;
  emptyText: string;
  caption?: string;
}) {
  const [sort, setSort] = useState<{ key: string; desc: boolean } | null>(null);
  const column = sort ? columns.find((c) => c.key === sort.key) : undefined;
  const shown =
    column?.sortValue && sort
      ? [...rows].sort((a, b) => {
          const x = column.sortValue!(a);
          const y = column.sortValue!(b);
          const order =
            x === y
              ? 0
              : x === null
                ? 1
                : y === null
                  ? -1
                  : typeof x === 'number' && typeof y === 'number'
                    ? x - y
                    : String(x).localeCompare(String(y));
          return sort.desc ? -order : order;
        })
      : rows;

  return (
    <div className="table-scroll">
      <table className="data-table">
        {caption && <caption className="visually-hidden">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key;
              return (
                <th
                  key={c.key}
                  scope="col"
                  className={c.numeric ? 'numeric' : undefined}
                  aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : undefined}
                >
                  {c.sortValue ? (
                    <button
                      type="button"
                      className="sort-button"
                      onClick={() => setSort({ key: c.key, desc: active ? !sort.desc : false })}
                    >
                      {c.label}
                      <span aria-hidden="true">{active ? (sort.desc ? ' ▼' : ' ▲') : ''}</span>
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <tr key={rowKey(row)} className={rowClass?.(row)}>
              {columns.map((c) => (
                <td key={c.key} className={c.numeric ? 'numeric' : undefined}>
                  {c.render(row)}
                </td>
              ))}
            </tr>
          ))}
          {(!loaded || rows.length === 0) && (
            <tr>
              <td colSpan={columns.length} className="empty-row">
                {loaded ? emptyText : 'Loading…'}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

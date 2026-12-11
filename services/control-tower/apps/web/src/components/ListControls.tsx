import { type FormEvent, useId, useState } from 'react';

/** Search box, filters, sort headers and pager shared by the list pages. */
export function SearchBox({
  initial,
  label,
  placeholder,
  onSearch,
}: {
  initial: string;
  label: string;
  placeholder: string;
  onSearch: (text: string) => void;
}) {
  const id = useId();
  const [text, setText] = useState(initial);

  function submit(event: FormEvent) {
    event.preventDefault();
    onSearch(text.trim());
  }

  return (
    <form onSubmit={submit} className="toolbar-search" role="search">
      <label className="visually-hidden" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="search"
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button type="submit" className="button-secondary">
        Search
      </button>
    </form>
  );
}

export function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string | null;
  options: { value: string; text: string }[];
  onChange: (value: string | null) => void;
}) {
  return (
    <label className="toolbar-filter">
      <span>{label}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">All</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.text}
          </option>
        ))}
      </select>
    </label>
  );
}

export function SortHeader<S extends string>({
  label,
  sortKey,
  sort,
  order,
  onSort,
}: {
  label: string;
  sortKey: S;
  sort: S;
  order: 'asc' | 'desc';
  onSort: (key: S) => void;
}) {
  const active = sort === sortKey;
  return (
    <th scope="col" aria-sort={active ? (order === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="sort-button" onClick={() => onSort(sortKey)}>
        {label}
        <span aria-hidden="true">{active ? (order === 'asc' ? ' ▲' : ' ▼') : ''}</span>
      </button>
    </th>
  );
}

export function Pager({
  page,
  pageSize,
  total,
  noun,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  noun: string;
  onPage: (page: number) => void;
}) {
  if (total === 0) return null;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="pager">
      <span>
        {(page - 1) * pageSize + 1} to {Math.min(page * pageSize, total)} of {total} {noun}
      </span>
      <button
        type="button"
        className="button-secondary"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        Previous
      </button>
      <span>
        Page {page} of {totalPages}
      </span>
      <button
        type="button"
        className="button-secondary"
        disabled={page >= totalPages}
        onClick={() => onPage(page + 1)}
      >
        Next
      </button>
    </div>
  );
}

/** The "nothing found" and "loading" rows of a table. */
export function TableStatusRow({
  columns,
  loaded,
  empty,
  failed,
  emptyText,
}: {
  columns: number;
  loaded: boolean;
  empty: boolean;
  failed: boolean;
  emptyText: string;
}) {
  if (failed || (loaded && !empty)) return null;
  return (
    <tr>
      <td colSpan={columns} className="empty-row">
        {loaded ? emptyText : 'Loading…'}
      </td>
    </tr>
  );
}

import { useSearchParams } from 'react-router';

/** BRS 4 element 1: warehouse, period and module persist across pages for the session. */
export const GLOBAL_FILTERS = ['warehouseId', 'period', 'module'] as const;
export type GlobalFilter = (typeof GLOBAL_FILTERS)[number];

const STORAGE_KEY = 'dss.globalFilters';

function isGlobal(name: string): name is GlobalFilter {
  return (GLOBAL_FILTERS as readonly string[]).includes(name);
}

function readSaved(): Partial<Record<GlobalFilter, string>> {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<GlobalFilter, string>) : {};
  } catch {
    return {};
  }
}

function save(changes: Record<string, string | null>) {
  const saved = readSaved();
  for (const [name, value] of Object.entries(changes)) {
    if (!isGlobal(name)) continue;
    if (value) saved[name] = value;
    else delete saved[name];
  }
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
}

/** Signing out forgets the filters, so the next person starts clean. */
export function clearGlobalFilters() {
  sessionStorage.removeItem(STORAGE_KEY);
}

/**
 * Page filters kept in the address. The global ones this page offers fall back to the
 * session's choice when the address has none, and a change is saved for the other pages.
 */
export function useFilterParams(offered: readonly string[]) {
  const [params, setParams] = useSearchParams();
  const saved = readSaved();

  function get(name: string): string | null {
    const value = params.get(name);
    if (value !== null) return value;
    return isGlobal(name) && offered.includes(name) ? (saved[name] ?? null) : null;
  }

  function update(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    save(changes);
    setParams(next);
  }

  /** The offered filters that have a value, for the API and for drill-down links. */
  function query(names: readonly string[] = offered): URLSearchParams {
    const result = new URLSearchParams();
    for (const name of names) {
      const value = get(name);
      if (value) result.set(name, value);
    }
    return result;
  }

  return { get, update, query };
}

/** A path with a query string, leaving out empty values. */
export function withQuery(
  path: string,
  values: Record<string, string | number | null | undefined>,
) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value !== null && value !== undefined && value !== '') query.set(name, String(value));
  }
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

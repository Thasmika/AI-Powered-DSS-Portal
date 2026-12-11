import { useSearchParams } from 'react-router';

/**
 * Filters, sort and page kept in the address, so the back button and a copied
 * link show the same list (Step 2 guide 12.1).
 */
export function useListParams<S extends string>(defaultSort: S) {
  const [params, setParams] = useSearchParams();
  const sort = (params.get('sort') ?? defaultSort) as S;
  const order: 'asc' | 'desc' = params.get('order') === 'desc' ? 'desc' : 'asc';
  const page = Math.max(1, Number(params.get('page')) || 1);

  /** Changes one part of the list and goes back to page 1. */
  function update(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next);
  }

  function sortBy(key: S) {
    update({ sort: key, order: sort === key && order === 'asc' ? 'desc' : 'asc' });
  }

  /** The API query: the named filters plus sort, order, page and page size. */
  function query(filters: string[], pageSize: number): URLSearchParams {
    const result = new URLSearchParams();
    for (const name of filters) {
      const value = params.get(name);
      if (value) result.set(name, value);
    }
    result.set('sort', sort);
    result.set('order', order);
    result.set('page', String(page));
    result.set('pageSize', String(pageSize));
    return result;
  }

  return { params, sort, order, page, update, sortBy, query };
}

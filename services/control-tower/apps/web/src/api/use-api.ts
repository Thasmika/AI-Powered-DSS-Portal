import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type FieldIssue } from './client.ts';

interface Loaded<T> {
  key: string;
  data?: T;
  error?: ApiError;
}

/**
 * Loads one GET address and reloads when it changes. Pass null to load nothing.
 * While a new address loads, the previous data stays visible (no flicker when paging).
 */
export function useApi<T>(path: string | null) {
  const [version, setVersion] = useState(0);
  const key = `${path}#${version}`;
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null);

  useEffect(() => {
    if (path === null) return;
    let cancelled = false;
    api<T>(path).then(
      (data) => !cancelled && setLoaded({ key, data }),
      (error: unknown) => !cancelled && setLoaded({ key, error: toApiError(error) }),
    );
    return () => {
      cancelled = true;
    };
  }, [path, key]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  /** Replaces the data with what a change request returned, without loading again. */
  const replace = useCallback((data: T) => setLoaded({ key, data }), [key]);

  return {
    data: loaded?.data,
    error: loaded?.key === key ? loaded.error : undefined,
    loading: path !== null && loaded?.key !== key,
    reload,
    replace,
  };
}

export function toApiError(error: unknown): ApiError {
  return error instanceof ApiError ? error : new ApiError(0, 'The request failed. Try again.');
}

/** The same field problems the API would send, found before sending (Step 2 guide 12.3). */
export function issuesFromZod(error: {
  issues: readonly { path: readonly PropertyKey[]; message: string }[];
}): FieldIssue[] {
  return error.issues.map((issue) => ({
    field: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

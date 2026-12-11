import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router';
import type { CurrentUser } from '@dss/shared';
import { api, ApiError, setSessionEndedHandler } from '../api/client.ts';
import { AuthContext, type AuthContextValue, type AuthState } from './auth-context.ts';

/**
 * Asks the API who is signed in. Returns null when the API could not answer
 * (network problem, server error), so a short outage does not sign anyone out.
 */
async function loadSession(): Promise<AuthState | null> {
  try {
    const user = await api<CurrentUser>('/auth/me');
    return { status: 'signedIn', user };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return { status: 'signedOut', sessionEnded: false };
    }
    console.error(error);
    return null;
  }
}

/** A person who was signed in and now is not: their session ended elsewhere or timed out. */
function nextState(previous: AuthState, loaded: AuthState | null): AuthState {
  if (!loaded) {
    return previous.status === 'loading' ? { status: 'signedOut', sessionEnded: false } : previous;
  }
  if (loaded.status === 'signedOut') {
    if (previous.status === 'signedIn') return { status: 'signedOut', sessionEnded: true };
    // Keep "Your session has ended" on the sign-in page after the redirect.
    if (previous.status === 'signedOut') return previous;
  }
  return loaded;
}

/**
 * Shares the signed-in person with every page (12.3). The session is checked
 * again on every page change and when the tab comes back into view, so a
 * sign-out in another tab or a timeout shows up straight away.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const { pathname } = useLocation();

  const refresh = useCallback(async () => {
    const loaded = await loadSession();
    setState((previous) => nextState(previous, loaded));
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadSession().then((loaded) => {
      if (!cancelled) setState((previous) => nextState(previous, loaded));
    });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === 'visible') void refresh();
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);

  useEffect(() => {
    setSessionEndedHandler(() => setState({ status: 'signedOut', sessionEnded: true }));
    return () => setSessionEndedHandler(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      refresh,
      async signIn(email, password) {
        const user = await api<CurrentUser>('/auth/login', {
          method: 'POST',
          body: { email, password },
        });
        setState({ status: 'signedIn', user });
      },
      async signOut() {
        try {
          await api('/auth/logout', { method: 'POST' });
        } finally {
          setState({ status: 'signedOut', sessionEnded: false });
        }
      },
    }),
    [state, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

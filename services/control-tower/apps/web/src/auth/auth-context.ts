import { createContext, useContext } from 'react';
import type { CurrentUser, Permission } from '@dss/shared';

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut'; sessionEnded: boolean }
  | { status: 'signedIn'; user: CurrentUser };

export interface AuthContextValue {
  state: AuthState;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  /** Reloads /api/auth/me, for example after the person's own details change. */
  refresh(): Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}

/** The signed-in person. Only for pages behind <RequireAuth>. */
export function useCurrentUser(): CurrentUser {
  const { state } = useAuth();
  if (state.status !== 'signedIn') throw new Error('useCurrentUser needs a signed-in user');
  return state.user;
}

/** Hides buttons the person may not use. The API still checks every action. */
export function useCan(): (permission: Permission) => boolean {
  const user = useCurrentUser();
  return (permission) => user.permissions.includes(permission);
}

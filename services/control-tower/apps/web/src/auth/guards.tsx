import type { Permission } from '@dss/shared';
import { Navigate, Outlet, useLocation } from 'react-router';
import { NotFoundPage } from '../pages/SimplePages.tsx';
import { useAuth } from './auth-context.ts';
import { loginAddress } from './safe-next.ts';

/** Pages behind this need a signed-in person; visitors go to sign-in and come back afterwards. */
export function RequireAuth() {
  const { state } = useAuth();
  const location = useLocation();

  if (state.status === 'loading') return <p className="page-loading">Loading…</p>;
  if (state.status === 'signedOut') {
    return <Navigate to={loginAddress(location.pathname + location.search)} replace />;
  }
  return <Outlet />;
}

/** Pages behind this also need a permission (any one of a list); others see the "not allowed" page. */
export function RequirePermission({ permission }: { permission: Permission | Permission[] }) {
  const { state } = useAuth();
  const anyOf = Array.isArray(permission) ? permission : [permission];
  if (state.status !== 'signedIn' || !anyOf.some((p) => state.user.permissions.includes(p))) {
    return <Navigate to="/forbidden" replace />;
  }
  return <Outlet />;
}

/** A module's pages while it is switched off (Administration, Modules) look like pages that do not exist. */
export function RequireModule({ moduleKey }: { moduleKey: string }) {
  const { state } = useAuth();
  if (state.status !== 'signedIn' || !state.user.modules.some((m) => m.key === moduleKey)) {
    return <NotFoundPage />;
  }
  return <Outlet />;
}

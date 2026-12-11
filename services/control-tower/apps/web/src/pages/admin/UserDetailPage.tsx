import { useState } from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router';
import { mayChangeUser, PERMISSIONS, type UserDetail } from '@dss/shared';
import { api } from '../../api/client.ts';
import { toApiError, useApi } from '../../api/use-api.ts';
import { useAuth, useCan, useCurrentUser } from '../../auth/auth-context.ts';
import { FormMessage } from '../../components/Field.tsx';
import { StatusBadge } from '../../components/StatusBadge.tsx';
import { formatDateTime, roleName } from '../../format.ts';
import { NotFoundPage } from '../SimplePages.tsx';
import { useUserFormLists } from './form-lists.ts';
import { ReportAccessTab } from './ReportAccessTab.tsx';
import { UserForm, type UserFormValues } from './UserForm.tsx';
import { Breadcrumb } from '../../components/Breadcrumb';

type Message = { kind: 'success' | 'error'; text: string } | null;

/** A fresh page for each user, so an open edit form never carries over to the next person. */
export function UserDetailRoute() {
  const { id } = useParams();
  return <UserDetailPage key={id} id={Number(id)} />;
}

/** Details, edit, actions and the "Report access" tab of one user (12.1). */
function UserDetailPage({ id }: { id: number }) {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const me = useCurrentUser();
  const can = useCan();
  const { refresh } = useAuth();

  const {
    data: user,
    error,
    replace,
    reload,
  } = useApi<UserDetail>(Number.isInteger(id) && id > 0 ? `/users/${id}` : null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(() => {
    const notice = (location.state as { notice?: string } | null)?.notice;
    return notice ? { kind: 'success', text: notice } : null;
  });
  const { lists, error: listError } = useUserFormLists(editing);

  if (!Number.isInteger(id) || id <= 0 || error?.status === 404) return <NotFoundPage />;
  if (error) return <FormMessage kind="error">{error.message}</FormMessage>;
  if (!user) return <p>Loading…</p>;

  const isMe = user.id === me.id;
  const canChange = mayChangeUser(me.permissions, { currentRoles: user.roles });
  const tab =
    params.get('tab') === 'reports' && can(PERMISSIONS.REPORT_GRANTS_MANAGE)
      ? 'reports'
      : 'details';

  /** Runs one action, shows its result, and reloads the details. */
  async function run(action: () => Promise<string>) {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ kind: 'success', text: await action() });
      reload();
    } catch (caught) {
      setMessage({ kind: 'error', text: toApiError(caught).message });
    } finally {
      setBusy(false);
    }
  }

  async function save(values: UserFormValues) {
    const saved = await api<UserDetail>(`/users/${user!.id}`, { method: 'PATCH', body: values });
    replace(saved);
    setEditing(false);
    setMessage({ kind: 'success', text: 'Changes saved.' });
    if (isMe) await refresh();
  }

  const post = (path: string) =>
    api<{ message?: string; ended?: number }>(path, { method: 'POST' });
  const base = `/users/${user.id}`;

  const actions = {
    resendInvite: () =>
      run(async () => (await post(`${base}/resend-invite`)).message ?? 'Invite queued.'),
    sendReset: () => run(async () => (await post(`${base}/send-reset`)).message ?? 'Reset queued.'),
    endSessions: () => {
      const text = isMe
        ? 'This signs you out everywhere, including this browser. Continue?'
        : `Sign ${user.fullName} out on every device?`;
      if (!window.confirm(text)) return;
      void run(async () => {
        const { ended } = await post(`${base}/end-sessions`);
        return `${ended ?? 0} open session(s) ended.`;
      });
    },
    setActive: (isActive: boolean) => {
      if (
        !isActive &&
        !window.confirm(
          `Disable ${user.fullName}? They are signed out at once and cannot sign in until enabled again.`,
        )
      ) {
        return;
      }
      void run(async () => {
        await api(base, { method: 'PATCH', body: { isActive } });
        return isActive ? 'The account is enabled.' : 'The account is disabled.';
      });
    },
  };

  return (
    <section>
      <Breadcrumb to="/admin/users" label="Users">
        {user.fullName}
      </Breadcrumb>
      <div className="page-header">
        <h1>
          {user.fullName} <StatusBadge status={user.status} />
        </h1>
      </div>

      {message && <FormMessage kind={message.kind}>{message.text}</FormMessage>}

      {can(PERMISSIONS.REPORT_GRANTS_MANAGE) && (
        <div className="tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'details'}
            onClick={() => setParams({}, { replace: true })}
          >
            Details
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'reports'}
            onClick={() => setParams({ tab: 'reports' }, { replace: true })}
          >
            Report access
          </button>
        </div>
      )}

      {tab === 'reports' ? (
        <ReportAccessTab userId={user.id} canChange={canChange} isMe={isMe} />
      ) : editing ? (
        <>
          {listError && <FormMessage kind="error">{listError.message}</FormMessage>}
          {!lists && !listError && <p>Loading…</p>}
          {lists && (
            <UserForm
              initial={{
                email: user.email,
                fullName: user.fullName,
                teamKey: user.team.key,
                roleKeys: user.roles,
                warehouseIds: user.warehouses.map((w) => w.id),
              }}
              {...lists}
              canAssignPrivileged={can(PERMISSIONS.USERS_ASSIGN_PRIVILEGED_ROLES)}
              submitLabel="Save changes"
              onSubmit={save}
              onCancel={() => setEditing(false)}
            />
          )}
        </>
      ) : (
        <>
          <dl className="details">
            <dt>E-mail</dt>
            <dd>{user.email}</dd>
            <dt>Team</dt>
            <dd>{user.team.name}</dd>
            <dt>Roles</dt>
            <dd>{user.roles.map(roleName).join(', ')}</dd>
            <dt>Warehouses</dt>
            <dd>
              {user.allWarehouses
                ? 'All warehouses (from the roles)'
                : user.warehouses.map((w) => `${w.code} ${w.name}`).join(', ') || 'None'}
            </dd>
            {user.siteHeadOf.length > 0 && (
              <>
                <dt>Site Head of</dt>
                <dd>{user.siteHeadOf.map((w) => w.code).join(', ')}</dd>
              </>
            )}
            <dt>Signs in with</dt>
            <dd>{user.authProvider === 'LOCAL' ? 'E-mail and password' : 'Microsoft account'}</dd>
            <dt>Password set</dt>
            <dd>{formatDateTime(user.passwordChangedAt)}</dd>
            <dt>Last sign-in</dt>
            <dd>{formatDateTime(user.lastLoginAt, 'Never')}</dd>
            <dt>Open sessions</dt>
            <dd>{user.openSessions}</dd>
            {user.status === 'LOCKED' && (
              <>
                <dt>Locked until</dt>
                <dd>{formatDateTime(user.lockedUntil)}</dd>
              </>
            )}
            <dt>Created</dt>
            <dd>{formatDateTime(user.createdAt)}</dd>
          </dl>

          {can(PERMISSIONS.USERS_MANAGE) && !canChange && (
            <FormMessage kind="info">
              Only an administrator can change accounts with the ADMIN or DSS Manager role.
            </FormMessage>
          )}

          {canChange && (
            <div className="action-bar">
              <button type="button" className="button-primary" onClick={() => setEditing(true)}>
                Edit
              </button>
              {user.isActive && user.status === 'INVITED' && (
                <button
                  type="button"
                  className="button-secondary"
                  disabled={busy}
                  onClick={actions.resendInvite}
                >
                  Resend invite
                </button>
              )}
              {user.isActive && user.authProvider === 'LOCAL' && user.status !== 'INVITED' && (
                <button
                  type="button"
                  className="button-secondary"
                  disabled={busy}
                  onClick={actions.sendReset}
                >
                  Send password reset
                </button>
              )}
              {user.openSessions > 0 && (
                <button
                  type="button"
                  className="button-secondary"
                  disabled={busy}
                  onClick={actions.endSessions}
                >
                  End sessions
                </button>
              )}
              {user.isActive && !isMe && (
                <button
                  type="button"
                  className="button-danger"
                  disabled={busy}
                  onClick={() => actions.setActive(false)}
                >
                  Disable account
                </button>
              )}
              {!user.isActive && (
                <button
                  type="button"
                  className="button-secondary"
                  disabled={busy}
                  onClick={() => actions.setActive(true)}
                >
                  Enable account
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

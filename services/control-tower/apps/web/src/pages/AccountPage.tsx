import { type FormEvent, useState } from 'react';
import { defaultSettingValue, REPORTS } from '@dss/shared';
import { api, ApiError } from '../api/client.ts';
import { useApi } from '../api/use-api.ts';
import { useCurrentUser } from '../auth/auth-context.ts';
import { Field, FormMessage } from '../components/Field.tsx';
import { PasswordRules } from '../components/PasswordRules.tsx';
import { passwordReady } from '../components/password-ready.ts';
import { roleName } from '../format.ts';

/** Own details (read only) and change password (Step 2 guide 9.6, 12.1). */
export function AccountPage() {
  const user = useCurrentUser();
  const reportNames = REPORTS.filter((r) => user.reports.includes(r.key)).map((r) => r.name);

  return (
    <section>
      <h1>My account</h1>
      <dl className="details">
        <dt>Name</dt>
        <dd>{user.fullName}</dd>
        <dt>E-mail</dt>
        <dd>{user.email}</dd>
        <dt>Team</dt>
        <dd>{user.team.name}</dd>
        <dt>Roles</dt>
        <dd>{user.roles.map(roleName).join(', ')}</dd>
        <dt>Warehouses</dt>
        <dd>
          {user.allWarehouses
            ? 'All warehouses'
            : user.warehouses.map((w) => `${w.code} ${w.name}`).join(', ') || 'None yet'}
        </dd>
        {user.siteHeadOf.length > 0 && (
          <>
            <dt>Site Head of</dt>
            <dd>{user.siteHeadOf.map((w) => w.code).join(', ')}</dd>
          </>
        )}
        <dt>Reports you can export</dt>
        <dd>{reportNames.length > 0 ? reportNames.join(', ') : 'None'}</dd>
      </dl>
      <p className="field-hint">
        To change these details, ask the DSS Manager or an administrator.
      </p>
      <ChangePasswordForm email={user.email} />
    </section>
  );
}

function ChangePasswordForm({ email }: { email: string }) {
  // The minimum the administrator set; the default shows while it loads, and the server checks again.
  const { data: rule } = useApi<{ minLength: number }>('/settings/password-rule');
  const minLength = rule?.minLength ?? defaultSettingValue('auth.passwordMinLength');
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await api('/auth/change-password', {
        method: 'POST',
        body: { currentPassword: current, newPassword: password },
      });
      setDone(true);
      setCurrent('');
      setPassword('');
      setConfirm('');
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught : new ApiError(0, 'The request failed. Try again.'),
      );
    } finally {
      setBusy(false);
    }
  }

  const fieldErrors = error?.issues.length ? error : null;

  return (
    <form className="card" onSubmit={submit} noValidate>
      <h2>Change password</h2>
      {done && (
        <FormMessage kind="success">
          Your password is changed. You stay signed in here; other browsers were signed out.
        </FormMessage>
      )}
      {error && !fieldErrors && <FormMessage kind="error">{error.message}</FormMessage>}
      <Field
        label="Current password"
        type="password"
        autoComplete="current-password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        error={fieldErrors?.issueFor('currentPassword')}
        required
      />
      <Field
        label="New password"
        type="password"
        autoComplete="new-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={fieldErrors?.issueFor('newPassword') ?? fieldErrors?.issueFor('password')}
        required
      />
      <Field
        label="Repeat the new password"
        type="password"
        autoComplete="new-password"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        required
      />
      <PasswordRules password={password} confirm={confirm} email={email} minLength={minLength} />
      <button
        type="submit"
        className="button-primary"
        disabled={busy || !current || !passwordReady(password, confirm, email, minLength)}
      >
        {busy ? 'Saving…' : 'Change password'}
      </button>
    </form>
  );
}

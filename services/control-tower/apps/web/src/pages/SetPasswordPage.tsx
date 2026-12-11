import { type FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { CheckLinkResponse } from '@dss/shared';
import { api, ApiError } from '../api/client.ts';
import { Field, FormMessage } from '../components/Field.tsx';
import { PasswordRules } from '../components/PasswordRules.tsx';
import { passwordReady } from '../components/password-ready.ts';
import { PublicLayout } from '../layout/PublicLayout.tsx';

type LinkState =
  | { status: 'checking' }
  | { status: 'invalid' }
  | { status: 'valid'; purpose: 'INVITE' | 'RESET'; maskedEmail: string; minLength: number }
  | { status: 'done'; purpose: 'INVITE' | 'RESET' };

/** Reads the code after "#token=" (it never reaches a server log, N-04). */
function tokenFromHash(): string {
  return new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
}

/** Invite and reset links share this page (Step 2 guide 9.2). */
export function SetPasswordPage() {
  const [token] = useState(tokenFromHash);
  const [link, setLink] = useState<LinkState>(() =>
    token ? { status: 'checking' } : { status: 'invalid' },
  );
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Remove the code from the address bar and browser history.
    window.history.replaceState(null, '', window.location.pathname);
    if (!token) return;
    let cancelled = false;
    api<CheckLinkResponse>('/auth/check-link', { method: 'POST', body: { token } })
      .then((result) => {
        if (cancelled) return;
        setLink(
          result.valid
            ? {
                status: 'valid',
                purpose: result.purpose,
                maskedEmail: result.maskedEmail,
                minLength: result.passwordMinLength,
              }
            : { status: 'invalid' },
        );
      })
      .catch(() => !cancelled && setLink({ status: 'invalid' }));
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (link.status !== 'valid') return;
    setBusy(true);
    setError(null);
    try {
      await api('/auth/set-password', { method: 'POST', body: { token, password } });
      setLink({ status: 'done', purpose: link.purpose });
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.issues.map((i) => i.message).join('. ') || caught.message
          : 'The request failed. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  if (link.status === 'checking') {
    return (
      <PublicLayout title="Choose a password">
        <p>Checking your link…</p>
      </PublicLayout>
    );
  }

  if (link.status === 'invalid') {
    return (
      <PublicLayout title="This link cannot be used">
        <FormMessage kind="error">
          This link is invalid, already used or expired. Links work once, and only the newest one
          works.
        </FormMessage>
        <p>
          If you were setting up a new account, ask the DSS team to resend your invite. If you were
          resetting your password, <Link to="/forgot-password">ask for a new reset link</Link>.
        </p>
      </PublicLayout>
    );
  }

  if (link.status === 'done') {
    return (
      <PublicLayout title="Password set">
        <FormMessage kind="success">
          {link.purpose === 'RESET'
            ? 'Your new password is set. For your safety, you were signed out everywhere.'
            : 'Your password is set and your account is ready.'}
        </FormMessage>
        <p className="form-footer">
          <Link to="/login" className="button-primary button-link">
            Go to sign in
          </Link>
        </p>
      </PublicLayout>
    );
  }

  return (
    <PublicLayout
      title={link.purpose === 'INVITE' ? 'Set up your account' : 'Choose a new password'}
    >
      <form onSubmit={submit} noValidate>
        <p>
          Account: <strong>{link.maskedEmail}</strong>
        </p>
        {error && <FormMessage kind="error">{error}</FormMessage>}
        <Field
          label="New password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoFocus
        />
        <Field
          label="Repeat the new password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />
        <PasswordRules password={password} confirm={confirm} email="" minLength={link.minLength} />
        <button
          type="submit"
          className="button-primary"
          disabled={busy || !passwordReady(password, confirm, '', link.minLength)}
        >
          {busy ? 'Saving…' : 'Set password'}
        </button>
      </form>
    </PublicLayout>
  );
}

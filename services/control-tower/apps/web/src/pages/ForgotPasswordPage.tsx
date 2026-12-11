import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { FORGOT_PASSWORD_MESSAGE } from '@dss/shared';
import { api, ApiError } from '../api/client.ts';
import { Field, FormMessage } from '../components/Field.tsx';
import { PublicLayout } from '../layout/PublicLayout.tsx';

/** Always the same confirmation, so the page never reveals who has an account (9.5). */
export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/forgot-password', { method: 'POST', body: { email } });
      setSent(true);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? (caught.issueFor('email') ?? caught.message)
          : 'The request failed. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicLayout title="Forgot password">
      {sent ? (
        <>
          <FormMessage kind="success">{FORGOT_PASSWORD_MESSAGE}</FormMessage>
          <p>
            The link works once and expires after one hour. Check your junk folder if it does not
            arrive.
          </p>
          <p className="form-footer">
            <Link to="/login">Back to sign in</Link>
          </p>
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <p>
            Enter the e-mail address of your account. We will send a link to choose a new password.
          </p>
          {error && <FormMessage kind="error">{error}</FormMessage>}
          <Field
            label="E-mail"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
          />
          <button type="submit" className="button-primary" disabled={busy || !email}>
            {busy ? 'Sending…' : 'Send reset link'}
          </button>
          <p className="form-footer">
            <Link to="/login">Back to sign in</Link>
          </p>
        </form>
      )}
    </PublicLayout>
  );
}

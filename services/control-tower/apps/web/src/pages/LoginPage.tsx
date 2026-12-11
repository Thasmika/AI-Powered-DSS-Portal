import { type FormEvent, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { IN_PORTAL, PORTAL_SIGN_IN_URL } from '../api/base.ts';
import { ApiError } from '../api/client.ts';
import { useAuth } from '../auth/auth-context.ts';
import { safeNext } from '../auth/safe-next.ts';
import { Field, FormMessage } from '../components/Field.tsx';
import { PublicLayout } from '../layout/PublicLayout.tsx';

export function LoginPage() {
  const { state, signIn } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get('next'));

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === 'signedIn') return <Navigate to={next} replace />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
      navigate(next, { replace: true });
    } catch (caught) {
      setPassword('');
      setError(caught instanceof ApiError ? caught.message : 'Sign-in failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const sessionEnded = state.status === 'signedOut' && state.sessionEnded;

  return (
    <PublicLayout title="Sign in">
      <form onSubmit={submit} noValidate>
        {sessionEnded && !error && (
          <FormMessage kind="info">Your session has ended. Please sign in again.</FormMessage>
        )}
        {error && <FormMessage kind="error">{error}</FormMessage>}
        {IN_PORTAL && (
          <p>
            <a className="button-primary" href={PORTAL_SIGN_IN_URL}>
              Continue with your DSS Portal sign-in
            </a>
          </p>
        )}
        <Field
          label="E-mail"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoFocus
        />
        <Field
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <button type="submit" className="button-primary" disabled={busy || !email || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="form-footer">
          <Link to="/forgot-password">Forgot password?</Link>
        </p>
      </form>
    </PublicLayout>
  );
}

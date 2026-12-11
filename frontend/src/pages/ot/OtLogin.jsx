import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import logoWide from '../../assets/logo-wide.png';
import startCartons from '../../ot/cartons.js';
import '../../ot/ot.css';

/**
 * Module 1.3 sign-in page. This is what the shared link opens (http://<portal>/ot -> #/ot),
 * so the six site people land straight on the OT Recovery sign-in, then in the report.
 */
export default function OtLogin({ onLogin, notice, portalUser, onBack }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const canvas = useRef(null);
  const card = useRef(null);

  useEffect(() => {
    document.title = 'OT Recovery, Claim & Demurrage · DSS Portal';
    const bg = startCartons(canvas.current, { count: 22 });
    return () => {
      bg.stop();
      document.title = 'DSS Portal';
    };
  }, []);

  // The card tilts toward the pointer (not when the user asked for less motion).
  const tilt = (e) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !card.current) return;
    const r = card.current.getBoundingClientRect();
    const x = (e.clientX - (r.left + r.width / 2)) / (window.innerWidth / 2);
    const y = (e.clientY - (r.top + r.height / 2)) / (window.innerHeight / 2);
    card.current.style.setProperty('--ry', `${(x * 9).toFixed(2)}deg`);
    card.current.style.setProperty('--rx', `${(-y * 7).toFixed(2)}deg`);
  };
  const untilt = () => {
    card.current?.style.setProperty('--ry', '0deg');
    card.current?.style.setProperty('--rx', '0deg');
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      onLogin(await api('/auth/login', { method: 'POST', body: { username, password } }));
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  };

  return (
    <main className="ot-login" onPointerMove={tilt} onPointerLeave={untilt}>
      <canvas ref={canvas} className="ot-cartons" aria-hidden="true" />
      <form ref={card} className="ot-login-card" onSubmit={submit}>
        <img className="ot-login-logo" src={logoWide} alt="3PL EFL" />
        <h1>OT Recovery, Claim &amp; Demurrage</h1>
        {portalUser ? (
          <p className="muted">
            Module 1.3 has its own sign-in. Use your site username and password; it decides which column you can fill in.
          </p>
        ) : (
          <p className="muted">Sign in to fill in your site's monthly figures.</p>
        )}
        {notice && !error && <div className="note">{notice}</div>}
        {error && <div className="alert">{error}</div>}
        <label className="field">
          <span>Username</span>
          <input autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} required />
        </label>
        <label className="field">
          <span>Password</span>
          <div className="pw">
            <input type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            <button type="button" onClick={() => setShow((v) => !v)}>
              {show ? 'Hide' : 'Show'}
            </button>
          </div>
        </label>
        <button className="btn primary lg block" type="submit" disabled={loading}>
          {loading ? (
            <>
              <span className="spinner light" /> Signing in…
            </>
          ) : (
            'Sign in'
          )}
        </button>
        {onBack && (
          <button type="button" className="btn ghost block" onClick={onBack}>
            ← Back to DSS Portal
          </button>
        )}
        <p className="fine">
          {portalUser ? `Signed in to the DSS Portal as ${portalUser.fullName || portalUser.username}. ` : ''}Forgot your password? Ask the DSS team to reset it.
        </p>
      </form>
    </main>
  );
}

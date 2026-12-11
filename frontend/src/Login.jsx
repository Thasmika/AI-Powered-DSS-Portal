import { useState } from 'react';
import { api } from './api.js';
import logo from './assets/logo.jpg';
import Scene3D from './components/Scene3D.jsx';

export default function Login({ onLogin, notice }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      onLogin(await api('/auth/login', { method: 'POST', body: { username, password } }));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login">
      <section className="login-hero">
        <Scene3D variant="login" className="login-scene" />
        <div className="login-hero-copy">
          <div className="login-logo">
            <img src={logo} alt="3PL EFL" />
          </div>
          <p className="eyebrow light">Logistics &amp; Supply Chain Management</p>
          <h1>
            DSS Portal
            <span>Decision support for logistics and supply chain management, across every warehouse, every day.</span>
          </h1>
        </div>
      </section>

      <form className="login-card" onSubmit={submit}>
        <h2>Sign in</h2>
        <p className="muted">Use your DSS logistics team account.</p>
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
        <p className="fine center">© {new Date().getFullYear()} 3PL EFL · DSS Team</p>
      </form>
    </div>
  );
}

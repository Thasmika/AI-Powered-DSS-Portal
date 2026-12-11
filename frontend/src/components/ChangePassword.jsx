import { useState } from 'react';
import { api, readSession, writeSession } from '../api.js';

/**
 * The signed-in person changes their own password (POST /api/auth/password).
 * Their other sessions end; this one continues with the new token the server returns.
 */
export default function ChangePassword({ onClose, onDone }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (next !== again) return setError('The two new passwords are different.');
    setBusy(true);
    try {
      const r = await api('/auth/password', { method: 'POST', body: { current, next } });
      writeSession({ ...readSession(), token: r.token });
      onDone?.();
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="dialog-backdrop" role="dialog" aria-modal="true" aria-labelledby="cpTitle" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="dialog" onSubmit={submit}>
        <h3 id="cpTitle">Change password</h3>
        <p>Use at least 10 characters with letters and numbers, and not your username. You stay signed in here; other devices are signed out.</p>
        {error && <div className="alert">{error}</div>}
        <div style={{ display: 'grid', gap: 12, marginTop: 14 }}>
          <label className="field">
            <span>Current password</span>
            <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required autoFocus />
          </label>
          <label className="field">
            <span>New password</span>
            <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={10} />
          </label>
          <label className="field">
            <span>New password again</span>
            <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required minLength={10} />
          </label>
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save password'}
          </button>
        </div>
      </form>
    </div>
  );
}

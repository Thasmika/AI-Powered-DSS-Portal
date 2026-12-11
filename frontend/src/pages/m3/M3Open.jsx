import { useEffect, useState } from 'react';
import { api } from '../../api.js';

/**
 * Module 3 · Operations Control Tower.
 * The Control Tower is its own app (services/control-tower), served by the portal at /m3/.
 * This page signs the portal user in to it (POST /api/m3/sso sets its session cookie), then opens it.
 */
export default function M3Open({ module, navigate }) {
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError('');
    api('/m3/sso', { method: 'POST', body: {} })
      .then((r) => {
        if (!cancelled) window.location.assign(r.url || '/m3/');
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <div className="modules-page">
      <button className="btn ghost sm sub-back" onClick={() => navigate('/')}>
        ← All modules
      </button>
      <div className="sub-hero">
        <span className="module-n">{module.n}</span>
        <div>
          <p className="eyebrow">Module {module.n}</p>
          <h1>{module.title}</h1>
          {error ? (
            <>
              <p className="alert error" role="alert">{error}</p>
              <button className="btn" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
            </>
          ) : (
            <p className="muted">Opening the Control Tower…</p>
          )}
        </div>
      </div>
    </div>
  );
}

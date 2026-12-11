import { useEffect, useMemo, useState } from 'react';
import { MODULES } from '../modules.js';
import { api } from '../api.js';
import { shortDate } from '../format.js';
import Scene3D from '../components/Scene3D.jsx';

const Arrow = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

/** Landing screen after login: the user picks which module to work in. */
export default function Modules({ user, navigate }) {
  const [latest, setLatest] = useState(null);

  useEffect(() => {
    api('/reports')
      .then((list) => setLatest(list[0] || null))
      .catch(() => {});
  }, []);

  // Share of sellable space in use per country = 1 - Sellable Space Index.
  const networkData = useMemo(() => {
    if (!latest) return null;
    const used = (idx) => (idx == null ? null : Math.max(0, Math.min(1, 1 - idx)));
    return {
      srilanka: { used: used(latest.slIndex) },
      india: { used: used(latest.indiaIndex) },
      malaysia: { used: used(latest.malaysiaIndex) },
      indonesia: { used: used(latest.indonesiaIndex) },
    };
  }, [latest]);

  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <div className="modules-page">
      <div className="modules-hero">
        <div className="mh-copy">
          <p className="eyebrow">DSS Portal · Logistics &amp; Supply Chain Management</p>
          <h1>
            {greet}, {(user.fullName || user.username).split(' ')[0]}
          </h1>
          <p className="muted">Logistics and supply chain management analysis for 3PL EFL: warehouse space, operations and trends. Select a module to continue.</p>
          <div className="mh-live">
            <span className="live-dot" /> Live logistics analysis{latest ? ` · ${shortDate(latest.reportDate)}` : ''}
          </div>
          <p className="mh-hint">Container stacks show how much sellable space each country is using, from the latest report.</p>
        </div>
        <Scene3D variant="network" className="mh-scene" data={networkData} />
      </div>

      <div className="module-grid">
        {MODULES.map((m) => {
          const live = !!m.path;
          return (
            <button
              key={m.n}
              className={`module-card ${live ? 'live' : 'soon'} ${m.theme ? `theme-${m.theme}` : ''}`}
              disabled={!live}
              onClick={() => live && navigate(m.path)}
            >
              <div className="mc-top">
                <span className="mc-n">Module {m.n}</span>
                <span className={`mc-status ${live ? 'on' : ''}`}>{live ? 'Available' : 'Coming soon'}</span>
              </div>
              <div className="mc-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d={m.icon} />
                </svg>
              </div>
              <h3>{m.title}</h3>
              <p>{m.description}</p>
              {live && (
                <span className="mc-open">
                  Open module <Arrow />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

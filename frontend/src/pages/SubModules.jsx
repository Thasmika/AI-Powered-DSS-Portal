const Arrow = ({ back }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={back ? 'M19 12H5M11 6l-6 6 6 6' : 'M5 12h14M13 6l6 6-6 6'} />
  </svg>
);

/** Sub-module selection page for a module that has `subs` (e.g. Module 1 · Routine Reports). */
export default function SubModules({ module, navigate }) {
  return (
    <div className="modules-page">
      <button className="btn ghost sm sub-back" onClick={() => navigate('/')}>
        <Arrow back /> All modules
      </button>

      <div className="sub-hero">
        <span className="module-n">{module.n}</span>
        <div>
          <p className="eyebrow">Module {module.n}</p>
          <h1>{module.title}</h1>
          <p className="muted">{module.description}</p>
        </div>
      </div>

      <div className="module-grid">
        {module.subs.map((s) => {
          const live = !!s.path;
          return (
            <button
              key={s.key}
              className={`module-card ${live ? 'live' : 'soon'}`}
              disabled={!live}
              onClick={() => live && navigate(s.path)}
            >
              <div className="mc-top">
                <span className="mc-n">Sub-module {s.n}</span>
                <span className={`mc-status ${live ? 'on' : ''}`}>{live ? 'Available' : 'Coming soon'}</span>
              </div>
              <div className="mc-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d={s.icon} />
                </svg>
              </div>
              <h3>{s.title}</h3>
              <p>{s.description}</p>
              {live && (
                <span className="mc-open">
                  Open report <Arrow />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

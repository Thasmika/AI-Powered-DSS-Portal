import { useCallback, useEffect, useState } from 'react';
import { readOtSession, readSession, revokeToken, setOnExpired, setOnOtExpired, writeOtSession, writeSession } from './api.js';
import { MODULES } from './modules.js';
import Login from './Login.jsx';
import Modules from './pages/Modules.jsx';
import SubModules from './pages/SubModules.jsx';
import Upload from './pages/Upload.jsx';
import Generate from './pages/Generate.jsx';
import History from './pages/History.jsx';
import Report from './pages/Report.jsx';
import Settings from './pages/Settings.jsx';
import ChatBot from './components/ChatBot.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import ChangePassword from './components/ChangePassword.jsx';
import SopNew from './pages/sop/SopNew.jsx';
import SopList from './pages/sop/SopList.jsx';
import SopView from './pages/sop/SopView.jsx';
import ForecastNew from './pages/forecast/ForecastNew.jsx';
import ForecastList from './pages/forecast/ForecastList.jsx';
import ForecastView from './pages/forecast/ForecastView.jsx';
import OtLogin from './pages/ot/OtLogin.jsx';
import OtReport from './pages/ot/OtReport.jsx';
import OtManage from './pages/ot/OtManage.jsx';
import ReconRun from './pages/recon/ReconRun.jsx';
import ReconHistory from './pages/recon/ReconHistory.jsx';
import ReconSaved from './pages/recon/ReconSaved.jsx';
import M3Open from './pages/m3/M3Open.jsx';
import logoWide from './assets/logo-wide.png';

/**
 * Hash routes:
 *   #/                      module selection (shown after login)
 *   #/m1                    Module 1 · Routine Reports (sub-module selection)
 *   #/m1/cbm/generate       Module 1.1 CBM Utilization · Generate report (9 CBM reports + min. commitments, 4 steps)
 *   #/m1/cbm/upload         Module 1.1 CBM Utilization · Upload a ready-made Summary
 *   #/m1/cbm/history        Module 1.1 CBM Utilization · Reports
 *   #/m1/cbm/report/<id>    Module 1.1 CBM Utilization · one report
 *   #/m1/cbm/settings       Module 1.1 CBM Utilization · Settings
 *   #/m1/forecast/new       Module 1.2 KFC Activewear Volume Forecast · New forecast
 *   #/m1/forecast/history   Module 1.2 KFC Activewear Volume Forecast · Saved forecasts
 *   #/m1/forecast/report/<id>  Module 1.2 KFC Activewear Volume Forecast · one saved forecast
 *   #/m1/ot/report[/<YYYY-MM>]  Module 1.3 OT Recovery, Claim & Demurrage · monthly report
 *   #/m1/ot/manage          Module 1.3 · link, site users, sites, change history (admin)
 *   #/m1/recon/new          Module 1.4 Weekly Inventory Reconciliation · Reconcile a week (3 steps)
 *   #/m1/recon/history      Module 1.4 · Saved weeks
 *   #/m1/recon/week/<YYYY-WW>  Module 1.4 · one saved week
 *   #/ot                    Module 1.3 sign-in page (the link sent to site users: http://<portal>/ot)
 *   (old #/m1/upload, #/m1/report/<id>, ... links redirect to #/m1/cbm/...)
 *   #/m2/new                Module 2 · Create SOP
 *   #/m2/list               Module 2 · Saved SOPs
 *   #/m2/sop/<id>           Module 2 · SOP editor
 */
const currentRoute = () => window.location.hash.replace(/^#/, '') || '/';

const Icon = ({ d }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const ICONS = {
  upload: 'M12 16V4M7 9l5-5 5 5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
  settings: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M14 4v4M8 10v4M16 16v4',
  back: 'M19 12H5M11 6l-6 6 6 6',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  newDoc: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 11v6M9 14h6',
  docs: 'M8 3h9a2 2 0 0 1 2 2v12M5 7h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z',
  table: 'M3 5h18v14H3zM3 10h18M3 15h18M9 5v14',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
};
const OT_HOME = '/m1/ot/report';

function UserBox({ user, onLogout, compact, onPassword }) {
  return (
    <div className={`me ${compact ? 'compact' : ''}`}>
      <span className="avatar">{(user.fullName || user.username).slice(0, 1).toUpperCase()}</span>
      <div>
        <strong>{user.fullName || user.username}</strong>
        <span>{user.role}</span>
      </div>
      {compact && (
        <>
          <button className="btn ghost sm" onClick={onPassword}>
            Change password
          </button>
          <button className="btn ghost sm" onClick={onLogout}>
            Sign out
          </button>
        </>
      )}
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(readSession);
  const [notice, setNotice] = useState('');
  const [route, setRoute] = useState(currentRoute);
  // Module 1.3 sign-in (separate from the portal sign-in; see api.js readOtSession).
  const [otSession, setOtSession] = useState(readOtSession);
  const [otNotice, setOtNotice] = useState('');
  const [pwOpen, setPwOpen] = useState(false);
  const [pwDone, setPwDone] = useState('');

  useEffect(() => {
    const on = () => {
      const r = currentRoute();
      setRoute(r);
      // Leaving Module 1.3 ends the 1.3 sign-in: coming back asks for it again.
      if (!r.startsWith('/m1/ot')) {
        writeOtSession(null);
        setOtSession(null);
      }
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  useEffect(
    () =>
      setOnOtExpired((msg) => {
        setOtSession(null);
        setOtNotice(msg);
      }),
    []
  );
  const otSignOut = () => {
    revokeToken(readOtSession()?.token);
    writeOtSession(null);
    setOtSession(null);
    setOtNotice('You signed out of Module 1.3.');
  };

  const logout = useCallback((msg = '') => {
    // Site users (Module 1.3) go back to their own sign-in page, the one their link opens.
    const site = readSession()?.user?.role === 'site';
    revokeToken(readSession()?.token);
    revokeToken(readOtSession()?.token);
    writeSession(null);
    writeOtSession(null);
    setSession(null);
    setOtSession(null);
    setNotice(msg);
    window.location.hash = site ? '/ot' : '/';
  }, []);

  useEffect(() => setOnExpired((msg) => logout(msg || 'Your session has expired. Please log in again.')), [logout]);

  const navigate = (to) => {
    window.location.hash = to;
    window.scrollTo(0, 0);
  };

  if (!session) {
    const signIn = (s, to) => {
      writeSession(s);
      setSession(s);
      setNotice('');
      window.location.hash = s.user?.role === 'site' ? OT_HOME : to;
    };
    // The link sent to the site users opens the Module 1.3 sign-in page.
    if (route === '/ot' || route.startsWith('/m1/ot')) return <OtLogin notice={notice} onLogin={(s) => signIn(s, OT_HOME)} />;
    // Site accounts (Module 1.3) cannot use the DSS Portal: they sign in only on the 1.3 page (/ot).
    return (
      <Login
        notice={notice}
        onLogin={(s) => {
          if (s.user?.role === 'site') {
            setNotice(`This account can only use Module 1.3 (OT Recovery, Claim & Demurrage). Sign in with the OT Recovery link: ${window.location.origin}/ot`);
            return;
          }
          signIn(s, '/');
        }}
      />
    );
  }

  const user = session.user;
  const isSiteUser = user.role === 'site';
  // Signed in and opening the shared link, or a site user anywhere outside Module 1.3: go to the OT report.
  if (route === '/ot' || (isSiteUser && !route.startsWith('/m1/ot/'))) {
    window.location.replace(`#${OT_HOME}`);
    return null;
  }
  const parts = route.split('/');
  const module = MODULES.find((m) => m.key === parts[1] && m.path);

  // Modules with sub-modules: /<module>/<sub>/<section>/<param>
  let sub = null;
  let section = parts[2];
  let param = parts[3];
  if (module?.subs) {
    sub = module.subs.find((s) => s.key === parts[2] && s.path) || null;
    if (sub) {
      section = parts[3];
      param = parts[4];
    } else if (module.key === 'm1' && ['generate', 'upload', 'history', 'report', 'settings'].includes(parts[2])) {
      // Old Module 1 links (before sub-modules) -> CBM Utilization Report.
      window.location.replace(`#/m1/cbm/${parts.slice(2).join('/')}`);
      return null;
    }
  }

  const homeHeader = (
    <header className="topbar">
      <div className="brand brand-row">
        <img className="brand-wide" src={logoWide} alt="3PL EFL" />
        <span className="brand-divider" aria-hidden="true" />
        <div>
          <strong>DSS Portal</strong>
          <span>Decision Support System</span>
        </div>
      </div>
      <UserBox user={user} onLogout={() => logout()} compact onPassword={() => setPwOpen(true)} />
    </header>
  );
  const passwordDialog = pwOpen && <ChangePassword onClose={() => setPwOpen(false)} onDone={() => setPwDone('Password changed.')} />;
  const passwordNote = pwDone && (
    <div className="pw-done" role="status" onAnimationEnd={() => setPwDone('')}>
      {pwDone}
    </div>
  );

  /* ---------- Sub-module selection ---------- */
  if (module?.subs && !sub) {
    return (
      <div className="home">
        {homeHeader}
        <SubModules module={module} navigate={navigate} />
        <ChatBot module="home" moduleTitle={`Module ${module.n} · ${module.title}`} />
        {passwordDialog}
        {passwordNote}
      </div>
    );
  }

  /* ---------- Module selection ---------- */
  if (!module) {
    return (
      <div className="home">
        {homeHeader}
        <Modules user={user} navigate={navigate} />
        <ChatBot module="home" moduleTitle="Portal home" />
        {passwordDialog}
        {passwordNote}
      </div>
    );
  }

  /* ---------- Module 3: Operations Control Tower (its own app at /m3/, see backend/src/m3/) ---------- */
  if (module.key === 'm3') {
    return (
      <div className="home">
        {homeHeader}
        <M3Open module={module} navigate={navigate} />
        {passwordDialog}
        {passwordNote}
      </div>
    );
  }

  /* ---------- Inside a module ---------- */
  const base = sub ? `/${module.key}/${sub.key}` : `/${module.key}`;
  const go = (to) => navigate(`${base}${to}`);
  const isForecast = module.key === 'm1' && sub?.key === 'forecast';
  const isOt = module.key === 'm1' && sub?.key === 'ot';
  const isRecon = module.key === 'm1' && sub?.key === 'recon';
  // Someone signed in to the portal (admin / manager) signs in again to Module 1.3 with a site account.
  // Site users who came through the /ot link already did, so their portal sign-in is used.
  if (isOt && !isSiteUser && !otSession) {
    return (
      <OtLogin
        portalUser={user}
        notice={otNotice}
        onBack={user.role === 'admin' ? () => navigate(`/${module.key}`) : undefined}
        onLogin={(s) => {
          writeOtSession(s);
          setOtSession(s);
          setOtNotice('');
        }}
      />
    );
  }
  const otUser = isSiteUser ? user : otSession?.user;
  let page;
  if (isOt) {
    if (section === 'manage' && otUser.role === 'admin') page = <OtManage key={otUser.username} user={otUser} navigate={go} />;
    else page = <OtReport key={`${otUser.username}|${param || 'default'}`} user={otUser} period={section === 'report' ? param : undefined} navigate={go} />;
  } else if (isRecon) {
    if (section === 'week' && param) page = <ReconSaved key={param} id={param} user={user} navigate={go} />;
    else if (section === 'history') page = <ReconHistory user={user} navigate={go} />;
    else page = <ReconRun user={user} navigate={go} />;
  } else if (isForecast) {
    if (section === 'report' && param) page = <ForecastView key={param} id={param} user={user} navigate={go} />;
    else if (section === 'history') page = <ForecastList user={user} navigate={go} />;
    else page = <ForecastNew user={user} navigate={go} />;
  } else if (module.key === 'm2') {
    if (section === 'sop' && param) page = <SopView key={param} id={param} user={user} navigate={go} />;
    else if (section === 'list') page = <SopList user={user} navigate={go} />;
    else page = <SopNew user={user} navigate={go} />;
  } else if (section === 'report' && param) page = <Report id={param} user={user} navigate={go} />;
  else if (section === 'history') page = <History user={user} navigate={go} />;
  else if (section === 'settings') page = <Settings user={user} />;
  else if (section === 'upload') page = <Upload user={user} navigate={go} />;
  else page = <Generate navigate={go} />;

  const navItem = (to, label, icon, match) => (
    <button className={`nav-item ${match ? 'on' : ''}`} onClick={() => go(to)}>
      <Icon d={ICONS[icon]} />
      {label}
    </button>
  );

  return (
    <div className={`shell ${module.theme ? `theme-${module.theme}` : ''}`}>
      <aside className="sidebar no-print">
        <div className="brand brand-stack">
          <img className="brand-wide" src={logoWide} alt="3PL EFL" />
          <div>
            <strong>DSS Portal</strong>
            <span>Decision Support System</span>
          </div>
        </div>

        {!isSiteUser && (
          <button className="nav-item back" onClick={() => navigate('/')}>
            <Icon d={ICONS.grid} />
            All modules
          </button>
        )}
        {sub && !isSiteUser && (
          <button className="nav-item back" onClick={() => navigate(`/${module.key}`)}>
            <Icon d={ICONS.back} />
            {module.title}
          </button>
        )}

        <div className="module-badge">
          <span className="module-n">{sub ? sub.n : module.n}</span>
          <div>
            <span className="mb-label">{sub ? `Module ${module.n} · ${module.short || module.title}` : `Module ${module.n}`}</span>
            <strong>{sub ? sub.title : module.title}</strong>
          </div>
        </div>

        {isOt ? (
          <>
            {navItem('/report', 'Monthly report', 'table', section === 'report' || !section)}
            {otUser.role === 'admin' && navItem('/manage', 'Manage', 'users', section === 'manage')}
          </>
        ) : isRecon ? (
          <>
            {navItem('/new', 'Reconcile', 'upload', section === 'new' || !section)}
            {navItem('/history', 'Saved weeks', 'history', section === 'history' || section === 'week')}
          </>
        ) : isForecast ? (
          <>
            {navItem('/new', 'New forecast', 'upload', section === 'new' || !section)}
            {navItem('/history', 'Saved forecasts', 'history', section === 'history' || section === 'report')}
          </>
        ) : module.key === 'm2' ? (
          <>
            {navItem('/new', 'Create SOP', 'newDoc', section === 'new' || !section)}
            {navItem('/list', 'Saved SOPs', 'docs', section === 'list' || section === 'sop')}
          </>
        ) : (
          <>
            {navItem('/generate', 'Generate report', 'upload', section === 'generate' || !section)}
            {navItem('/upload', 'Upload Summary', 'upload', section === 'upload')}
            {navItem('/history', 'Reports', 'history', section === 'history' || section === 'report')}
            {navItem('/settings', 'Settings', 'settings', section === 'settings')}
          </>
        )}

        <div className="sidebar-foot">
          {isOt && !isSiteUser && (
            <div className="ot-signed">
              <span className="mb-label">Module 1.3 sign-in</span>
              <strong>
                {otUser.fullName || otUser.username}
                {otUser.site ? ` · ${otUser.site}` : ` · ${otUser.role}`}
              </strong>
              <button className="btn ghost sm block" onClick={otSignOut}>
                Sign out of 1.3
              </button>
            </div>
          )}
          <UserBox user={user} />
          <button className="btn ghost sm block" onClick={() => setPwOpen(true)}>
            Change password
          </button>
          <button className="btn ghost sm block" onClick={() => logout()}>
            Sign out
          </button>
        </div>
      </aside>
      <main className="main">
        <ErrorBoundary resetKey={route}>{page}</ErrorBoundary>
      </main>
      {passwordDialog}
      {passwordNote}
      <ChatBot module={sub?.chat || module.key} moduleTitle={sub ? `Module ${sub.n} · ${sub.short || sub.title}` : `Module ${module.n} · ${module.short || module.title}`} reportId={section === 'report' || section === 'sop' || section === 'week' ? param : null} />
    </div>
  );
}

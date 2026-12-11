/**
 * Module 3 · Operations Control Tower.
 *
 * The Control Tower is its own program (NestJS API + background worker + MySQL), kept in
 * services/control-tower. The portal makes it feel like any other module:
 *   - start():  on a normal install (`npm start`), the portal starts it and restarts it if it
 *               stops. In Docker it runs as its own container instead (M3_SERVICE_URL).
 *   - proxy:    everything under /m3 goes to it: its pages (/m3/...) and its API (/m3/api/...).
 *               People only ever open the portal's address.
 *   - sso:      POST /api/m3/sso signs the portal user in to it (single sign-on), so nobody
 *               signs in twice. Its own e-mail + password sign-in keeps working too.
 *
 * Data: the portal's main database <data>/dss-portal.db (SQLite), and uploads in <data>/m3/file-store.
 * Settings: the M3_* lines in backend/.env (see backend/.env.example); none are required.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { dataPath } = require('../paths');

const CT_DIR = path.resolve(__dirname, '..', '..', '..', 'services', 'control-tower');
const ENTRY = path.join(CT_DIR, 'portal-entry.mjs');
const BUILT = path.join(CT_DIR, 'apps', 'api', 'dist', 'main.js');
const LOCAL_PORT = Number(process.env.M3_API_PORT || 5110);
/** Exit code of portal-entry.mjs when a setting is missing: do not restart, show the message. */
const EXIT_NOT_CONFIGURED = 78;

const external = (process.env.M3_SERVICE_URL || '').replace(/\/+$/, '');
const target = new URL(external || `http://127.0.0.1:${LOCAL_PORT}`);
// Shared with the Control Tower so only this server can sign people in there. Docker: set it in .env.
const ssoSecret = process.env.M3_PORTAL_SSO_SECRET || crypto.randomBytes(32).toString('hex');

const state = { status: external ? 'external' : 'stopped', message: '' };
if (external && !process.env.M3_PORTAL_SSO_SECRET) {
  console.warn('[m3] M3_PORTAL_SSO_SECRET is not set in backend/.env: Module 3 cannot sign people in from the portal.');
}
let child = null;
let stopping = false;

/* ---------------- starting the Control Tower (normal install, not Docker) ---------------- */

function start() {
  if (external) return;
  if (!fs.existsSync(ENTRY) || !fs.existsSync(BUILT)) {
    state.status = 'not-installed';
    state.message = 'Module 3 is not installed yet. Run "npm run install:all" and "npm run build" in the portal folder, then restart the portal.';
    console.warn(`[m3] ${state.message}`);
    return;
  }
  launch();
  process.once('exit', stop);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(sig, () => {
      stop();
      process.exit(0);
    });
  }
}

function launch() {
  state.status = 'starting';
  state.message = 'Module 3 is starting. Try again in a few seconds.';
  const env = {
    ...process.env,
    M3_API_PORT: String(LOCAL_PORT),
    M3_PORTAL_SSO_SECRET: ssoSecret,
    // The portal's data folder: the main database dss-portal.db, and Module 3's files in m3/ (README rule 3).
    M3_PORTAL_DATA_DIR: dataPath(),
    M3_WEB_BASE_URL: process.env.M3_WEB_BASE_URL || `${(process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 5100}`).replace(/\/+$/, '')}/m3`,
  };
  child = spawn(process.execPath, [ENTRY, 'all'], { cwd: CT_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const relay = (stream, log) => {
    let rest = '';
    stream.on('data', (chunk) => {
      const lines = (rest + chunk).split(/\r?\n/);
      rest = lines.pop();
      for (const line of lines) if (line.trim()) log(`[m3] ${line}`);
      if (state.status === 'starting' && /API running on/.test(String(chunk))) {
        state.status = 'running';
        state.message = '';
      }
    });
  };
  relay(child.stdout, console.log);
  relay(child.stderr, console.error);
  child.on('exit', (code) => {
    child = null;
    if (stopping) return;
    if (code === EXIT_NOT_CONFIGURED) {
      state.status = 'not-configured';
      state.message = 'Module 3 settings are incomplete. See the [m3] lines in the portal window.';
      return;
    }
    state.status = 'starting';
    console.error(`[m3] The Control Tower stopped (code ${code}). Restarting in 10 seconds.`);
    setTimeout(() => !stopping && launch(), 10_000).unref();
  });
}

/** Stops the Control Tower with everything it started (API and worker). */
function stop() {
  stopping = true;
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    child.kill('SIGTERM');
  }
}

/* ---------------- /m3: pages and API of the Control Tower ---------------- */

const HOP_HEADERS = ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer'];

/**
 * Mounted at /m3 before the portal's own body parsers, so uploads pass through untouched.
 *   /m3/api/...  -> Control Tower /api/...
 *   /m3/...      -> Control Tower /m3/... (its web app)
 */
function proxy(req, res) {
  const url = req.url || '/';
  if (req.originalUrl === '/m3') return res.redirect(302, '/m3/');
  const isApi = url === '/api' || url.startsWith('/api/') || url.startsWith('/api?');
  // Only this server may use the single sign-on address (with the shared secret).
  if (isApi && /^\/api\/auth\/portal-sso\b/i.test(url)) return res.status(404).json({ error: 'Not found.' });

  const headers = { ...req.headers };
  for (const h of HOP_HEADERS) delete headers[h];
  headers['x-forwarded-for'] = req.ip || req.socket.remoteAddress || '';
  headers['x-forwarded-proto'] = req.protocol;
  headers['x-forwarded-host'] = req.get('host') || '';
  // The portal's sign-in token is not for the Control Tower: it uses its own session cookie.
  delete headers.authorization;

  const upstream = http.request(
    { hostname: target.hostname, port: target.port, method: req.method, path: isApi ? url : `/m3${url}`, headers },
    (up) => {
      const out = { ...up.headers };
      for (const h of HOP_HEADERS) delete out[h];
      res.writeHead(up.statusCode || 502, out);
      up.pipe(res);
    }
  );
  upstream.setTimeout(10 * 60 * 1000); // large imports and report exports
  upstream.on('error', () => {
    if (res.headersSent) return res.destroy();
    const message = state.message || 'Module 3 (Control Tower) is not reachable right now. Try again in a minute.';
    if (isApi) return res.status(502).json({ message, error: message });
    res.status(502).type('html').send(unavailablePage(message));
  });
  req.pipe(upstream);
}

function unavailablePage(message) {
  const safe = String(message).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Module 3 · Control Tower</title>
<meta http-equiv="refresh" content="10"></head><body style="font-family:system-ui,sans-serif;max-width:560px;margin:80px auto;padding:0 20px;color:#1f2937">
<h1 style="font-size:22px">Operations Control Tower</h1><p>${safe}</p><p><a href="/#/">Back to the DSS Portal</a></p></body></html>`;
}

/* ---------------- single sign-on: POST /api/m3/sso ---------------- */

/** Behind requireAuth: signs req.user in to the Control Tower and sets its session cookie. */
async function sso(req, res) {
  const { username, fullName, role } = req.user;
  if (role !== 'admin' && role !== 'manager') return res.status(403).json({ error: 'Your account cannot open Module 3.' });
  if (state.status === 'not-installed' || state.status === 'not-configured') return res.status(503).json({ error: state.message });

  let answer;
  try {
    answer = await postJson('/api/auth/portal-sso', {
      username,
      fullName: fullName || username,
      role,
      ipAddress: (req.ip || '').slice(0, 45) || null,
      userAgent: (req.get('user-agent') || '').slice(0, 255) || null,
    });
  } catch {
    return res.status(503).json({ error: state.message || 'Module 3 (Control Tower) is not reachable right now. Try again in a minute.' });
  }
  if (answer.status !== 200 || !answer.body?.token) {
    const why = answer.body?.message || answer.body?.error;
    return res.status(answer.status === 403 ? 403 : 502).json({ error: typeof why === 'string' ? why : 'Module 3 could not sign you in.' });
  }
  // The Control Tower's own session cookie (same name and rules as its sign-in page sets).
  const secure = req.secure || /^https:/i.test(process.env.PUBLIC_URL || '');
  res.cookie('dss_session', answer.body.token, { httpOnly: true, sameSite: 'strict', secure, path: '/' });
  res.json({ url: '/m3/' });
}

function postJson(urlPath, body) {
  const data = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const r = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        method: 'POST',
        path: urlPath,
        timeout: 15_000,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
          'X-DSS-Request': '1',
          'X-DSS-Portal-Secret': ssoSecret,
        },
      },
      (up) => {
        let text = '';
        up.setEncoding('utf8');
        up.on('data', (c) => (text += c));
        up.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* not JSON */
          }
          resolve({ status: up.statusCode, body: json });
        });
      }
    );
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', reject);
    r.end(data);
  });
}

/** GET /api/m3/status: is Module 3 running? (Shown when it cannot be opened.) */
function status(req, res) {
  res.json({ status: state.status, message: state.message });
}

module.exports = { start, stop, proxy, sso, status };

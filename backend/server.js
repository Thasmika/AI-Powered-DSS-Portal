const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const cors = require('cors');
const helmet = require('helmet');
const { login, logout, requireAuth, ensureAdmin, changePassword } = require('./src/auth');
const { rateLimit } = require('./src/rateLimit');
const { parseSummary } = require('./src/parseSummary');
const { buildReport } = require('./src/report');
const store = require('./src/store');
const { chatHandler, chatStatus } = require('./src/chat');
const shares = require('./src/shares');
const os = require('os');

const PORT = process.env.PORT || 5100;
const app = express();
// Behind a reverse proxy (nginx, Caddy, Traefik): trust its X-Forwarded-* headers so share links
// use https and the login lockout sees the real client IP. TRUST_PROXY=1 = one proxy in front.
if (process.env.TRUST_PROXY) {
  const tp = process.env.TRUST_PROXY;
  app.set('trust proxy', /^\d+$/.test(tp) ? Number(tp) : tp === 'true' ? true : tp);
}
/* Module 3 · Operations Control Tower (services/control-tower): its pages and API under /m3, passed
   through before the portal's own headers and body parsers (it sets its own). See src/m3/service.js. */
const m3 = require('./src/m3/service');
app.use('/m3', m3.proxy);

/* Security headers: Content-Security-Policy (blocks injected scripts), no framing (clickjacking),
   nosniff, no Referer (share links are not leaked to other sites), and HSTS when served over https. */
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], // inline style="" in report tables
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        workerSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    // HSTS only makes sense when the portal is reached over https (PUBLIC_URL / reverse proxy).
    strictTransportSecurity: /^https:/i.test(process.env.PUBLIC_URL || '') ? { maxAge: 15552000 } : false,
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'no-referrer' },
  })
);
// The web app is served by this same server (and the Vite dev server proxies /api), so no cross-site
// access is needed. Only origins listed in CORS_ORIGINS (comma separated) may call the API from a browser.
const corsOrigins = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
if (corsOrigins.length) app.use('/api', cors({ origin: corsOrigins }));
app.use(express.json({ limit: '2mb' }));
// API answers hold business data: never keep them in browser or proxy caches. No camera / microphone / location use.
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  next();
});

ensureAdmin();
if (process.env.NODE_ENV === 'production' && !process.env.PUBLIC_URL) {
  console.warn('PUBLIC_URL is not set in backend/.env: share links are built from the Host header of each request. Set it to the address people use.');
}

const requireAdmin = (req, res, next) =>
  req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Only an admin can do this.' });

/* Rate limits (per IP for login, per user for the costly AI and upload endpoints). */
const loginLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 60, message: 'Too many login attempts from this address. Try again in 15 minutes.' });
const byUser = (req) => req.user?.username;
const aiLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 120, key: byUser, message: 'You have used the AI features a lot in the last hour. Please wait a while and try again.' });
const uploadLimit = rateLimit({ windowMs: 10 * 60 * 1000, max: 60, key: byUser, message: 'Too many uploads. Please wait a few minutes and try again.' });

app.get('/api/health', (req, res) => res.json({ ok: true }));
app.post('/api/auth/login', loginLimit, (req, res, next) => login(req, res).catch(next));
app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: req.user }));
app.post('/api/auth/logout', requireAuth, logout);
const passwordLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, key: (req) => req.user?.username, message: 'Too many password change attempts. Try again in 15 minutes.' });
app.post('/api/auth/password', requireAuth, passwordLimit, (req, res, next) => changePassword(req, res).catch(next));

/* ---------------- Module 1: CBM Utilization Report ---------------- */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 10, fieldSize: 10 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = /\.(xlsx|xlsm|xls)$/i.test(file.originalname);
    cb(ok ? null : new Error('Please upload the Summary Excel file (.xlsx, .xlsm or .xls).'), ok);
  },
});

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

app.post('/api/reports', requireAuth, uploadLimit, (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });
    const reportDate = String(req.body.reportDate || '');
    if (!ISO_DATE.test(reportDate)) return res.status(400).json({ error: 'Choose the report date.' });
    try {
      const parsed = parseSummary(req.file.buffer, req.file.originalname);
      const settings = store.getSettings();
      const result = buildReport(parsed.inputs, settings);
      const { report, replaced } = store.saveReport({
        reportDate,
        fileName: req.file.originalname,
        sheetName: parsed.sheetName,
        uploadedBy: req.user.fullName || req.user.username,
        uploadedAt: new Date().toISOString(),
        inputs: parsed.inputs,
        sources: parsed.sources,
        warnings: parsed.warnings,
        result,
      });
      res.json({ id: report.id, replaced });
    } catch (e) {
      console.error('Summary parse failed:', e);
      res.status(422).json({ error: e.message || 'Could not read the Summary sheet.' });
    }
  });
});

app.get('/api/reports', requireAuth, (req, res) => res.json(store.listReports()));

app.get('/api/reports/:id', requireAuth, (req, res) => {
  const report = store.getReport(req.params.id);
  if (!report) return res.status(404).json({ error: 'Report not found.' });
  res.json({ report, trends: store.getTrends(report.reportDate) });
});

/** Re-runs the calculations of a saved report with the current settings. */
app.post('/api/reports/:id/recalculate', requireAuth, requireAdmin, (req, res) => {
  const report = store.getReport(req.params.id);
  if (!report) return res.status(404).json({ error: 'Report not found.' });
  const result = buildReport(report.inputs, store.getSettings());
  // A report made from the 4-step flow keeps the minimum list its Summary was made with.
  if (report.minCommitments?.length) result.minCommitments = report.minCommitments;
  const { report: saved } = store.saveReport({ ...report, id: undefined, result, recalculatedAt: new Date().toISOString() });
  res.json({ id: saved.id });
});

app.delete('/api/reports/:id', requireAuth, requireAdmin, (req, res) => {
  if (!store.deleteReport(req.params.id)) return res.status(404).json({ error: 'Report not found.' });
  shares.removeReportShares(req.params.id);
  res.json({ ok: true });
});

/* ---------------- Downloads & sharing ---------------- */
// filename="..." gets a plain-ASCII copy (no quotes, control or non-ASCII characters, which would break the header);
// filename* carries the real name for browsers.
const disposition = (kind, name) =>
  `${kind}; filename="${String(name).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`;
const attachment = (name) => disposition('attachment', name);

const reportFileName = (report, ext) => `Result Report ${report.reportDate}.${ext}`;
/** First bytes of a real PDF / Excel (.xlsx is a zip) / PNG file. */
const SIGNATURE = { pdf: '%PDF-', xlsx: 'PK\u0003\u0004', png: '\u0089PNG\r\n\u001a\n' };
const FORMAT_NAME = { pdf: 'PDF', xlsx: 'Excel', png: 'picture' };
const hasSignature = (file, format) => !!file && file.buffer.subarray(0, SIGNATURE[format].length).toString('latin1') === SIGNATURE[format];

/**
 * Address other people can open. When the portal is used on http://localhost, the link
 * uses this computer's network (LAN) address instead, so colleagues on the same network can open it.
 */
function publicBase(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  // Only a plain host[:port] is used; anything odd in the Host header falls back to localhost.
  const raw = req.get('host') || '';
  const host = /^[a-z0-9.-]+(:\d{1,5})?$|^\[[0-9a-f:]+\](:\d{1,5})?$/i.test(raw) ? raw : `localhost:${PORT}`;
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/i.test(host)) return `${req.protocol}://${host}`;
  const lan = Object.values(os.networkInterfaces())
    .flat()
    .find((n) => n && n.family === 'IPv4' && !n.internal);
  return lan ? `http://${lan.address}:${PORT}` : `${req.protocol}://${host}`;
}

const shareJson = (req, s) => ({
  token: s.token,
  format: s.format,
  fileName: s.fileName,
  size: s.size,
  createdBy: s.createdBy,
  createdAt: s.createdAt,
  expiresAt: s.expiresAt,
  downloads: s.downloads,
  url: `${publicBase(req)}/api/shared/${s.token}`,
});

const fileUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024, files: 1, fields: 10, fieldSize: 10 * 1024 } });

/** Creates a share link for a PDF or Excel file made in the browser (sent as `file`). */
app.post('/api/reports/:id/shares', requireAuth, uploadLimit, (req, res) => {
  fileUpload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    const report = store.getReport(req.params.id);
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    const format = String(req.body.format || '');
    const days = Math.min(30, Math.max(1, Number(req.body.days) || 7));
    if (!['pdf', 'xlsx'].includes(format)) return res.status(400).json({ error: 'Choose PDF or Excel.' });
    if (!hasSignature(req.file, format)) return res.status(400).json({ error: `The ${FORMAT_NAME[format]} file is missing.` });
    const buffer = req.file.buffer;
    const share = shares.createShare({
      reportId: report.id,
      format,
      fileName: reportFileName(report, format),
      buffer,
      createdBy: req.user.fullName || req.user.username,
      days,
    });
    res.json(shareJson(req, share));
  });
});

app.get('/api/reports/:id/shares', requireAuth, (req, res) => res.json(shares.listShares(req.params.id).map((s) => shareJson(req, s))));

app.delete('/api/shares/:token', requireAuth, (req, res) => {
  if (!shares.revokeShare(req.params.token)) return res.status(404).json({ error: 'Link not found.' });
  res.json({ ok: true });
});

/** Public download of a shared file (no login). */
app.get('/api/shared/:token', (req, res) => {
  const found = shares.openShare(req.params.token);
  if (!found) return res.status(404).type('text/plain').send('This link has expired or was removed. Ask the sender for a new link.');
  res.setHeader('Content-Type', found.type);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  // A picture opens in the browser (it can still be saved); PDF / Excel download.
  res.setHeader('Content-Disposition', disposition(found.share.format === 'png' ? 'inline' : 'attachment', found.share.fileName));
  res.sendFile(found.file);
});

/* ---------------- Module 1.2: KFC Activewear Volume Forecast ---------------- */
const forecastStore = require('./src/forecast/store');
const forecastShareKey = (id) => `forecast:${id}`; // share links of a forecast (see src/forecast/routes.js DELETE)

/** Creates a share link for the forecast Summary Report as a picture (PNG) or Excel file, made in the browser. */
app.post('/api/forecast/:id/shares', requireAuth, uploadLimit, (req, res) => {
  fileUpload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    const rec = forecastStore.getForecast(req.params.id);
    if (!rec) return res.status(404).json({ error: 'Forecast not found.' });
    const format = String(req.body.format || '');
    const days = Math.min(30, Math.max(1, Number(req.body.days) || 7));
    if (!['png', 'xlsx'].includes(format)) return res.status(400).json({ error: 'Choose Picture or Excel.' });
    if (!hasSignature(req.file, format)) return res.status(400).json({ error: `The ${FORMAT_NAME[format]} file is missing.` });
    const h = rec.result.horizon;
    const share = shares.createShare({
      reportId: forecastShareKey(rec.id),
      format,
      fileName: `KFC Activewear Summary Report - ${h[0].label} to ${h[h.length - 1].label} (as at ${rec.result.inventory.date}).${format}`,
      buffer: req.file.buffer,
      createdBy: req.user.fullName || req.user.username,
      days,
    });
    res.json(shareJson(req, share));
  });
});

app.get('/api/forecast/:id/shares', requireAuth, (req, res) => res.json(shares.listShares(forecastShareKey(req.params.id)).map((s) => shareJson(req, s))));

app.use('/api/forecast', requireAuth, require('./src/forecast/routes'));

/* Module 1.1 - 4-step flow: 9 CBM reports + Minimum Billable Commitment -> Summary -> report */
app.use('/api/cbm', requireAuth, require('./src/cbm/routes'));

/* ---------------- Module 1.4: Weekly Inventory Reconciliation (backend/src/recon) ------------------------------------------ */
app.use('/api/recon', requireAuth, require('./src/recon/routes'));

/* ---------------- Module 1.3: OT Recovery, Claim & Demurrage ---------------- */
// The link the admin sends to the site users (this computer's network address when used on localhost).
app.get('/api/ot/link', requireAuth, (req, res) => res.json({ url: `${publicBase(req)}/ot` }));
// Every save rewrites the module's data file: cap changes per user (normal typing is far below this).
const otWriteLimit = rateLimit({ windowMs: 10 * 60 * 1000, max: 900, key: byUser, message: 'Too many changes in a short time. Please wait a few minutes and try again.' });
app.use('/api/ot', requireAuth, (req, res, next) => (req.method === 'GET' ? next() : otWriteLimit(req, res, next)), require('./src/ot/routes'));

/* ---------------- Module 2: SOP Generator (LangGraph agent) ---------------- */
app.post('/api/sop/generate', requireAuth, aiLimit); // AI cost: rate limited, then handled by the router below
app.use('/api/sop', requireAuth, require('./src/sop/routes'));

/* ---------------- Module 3: Operations Control Tower (single sign-on into /m3/) ---------------- */
app.post('/api/m3/sso', requireAuth, m3.sso);
app.get('/api/m3/status', requireAuth, m3.status);

/* ---------------- AI Assistant (every module) ---------------- */
app.get('/api/chat/status', requireAuth, chatStatus);
app.post('/api/chat', requireAuth, aiLimit, chatHandler);

app.get('/api/settings', requireAuth, (req, res) => res.json(store.getSettings()));

app.put('/api/settings', requireAuth, requireAdmin, (req, res) => {
  const s = req.body;
  const groups = ['srilanka', 'malaysia', 'indonesia', 'india'];
  const bad = !s || typeof s !== 'object' || groups.some((g) => !Array.isArray(s[g])) || !Array.isArray(s.minCommitments);
  if (bad) return res.status(400).json({ error: 'Settings are incomplete.' });
  if (JSON.stringify(s).length > 300 * 1024) return res.status(400).json({ error: 'Settings are too large.' });
  for (const g of groups) {
    for (const site of s[g]) {
      if (!site || typeof site !== 'object' || typeof site.key !== 'string') return res.status(400).json({ error: 'Settings are incomplete.' });
      site.name = String(site.name ?? site.key).slice(0, 120);
      if (!(Number(site.capacity) >= 0) || !(Number(site.margin) >= 0 && Number(site.margin) < 1)) {
        return res.status(400).json({ error: `${site.name}: capacity must be 0 or more and margin between 0% and 99%.` });
      }
    }
  }
  if (!(Number(s.daysPerMonth) > 0)) return res.status(400).json({ error: 'Days per month must be more than 0.' });
  // Summary rules (4-step flow): lists of client codes.
  const prev = store.getSettings();
  const codes = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((c) => String(c).trim().toUpperCase().slice(0, 30)).filter(Boolean).slice(0, 100);
  const r = s.summaryRules || prev.summaryRules || {};
  s.summaryRules = { kfcExclude: codes(r.kfcExclude), egfCwClients: codes(r.egfCwClients), egfExclude: codes(r.egfExclude), below25Exclude: codes(r.below25Exclude) };
  s.migrations = prev.migrations;
  res.json(store.saveSettings(s));
});

/* Unknown API address: answer with JSON, not the web page below (which hid missing routes as "200 OK"). */
app.use('/api', (req, res) => res.status(404).json({ error: `Not found: ${req.method} /api${req.path}. The portal backend may be out of date.` }));

/* Errors: answer with a short JSON message, never a stack trace. */
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(`${req.method} ${req.originalUrl} failed:`, err);
  if (res.headersSent) return res.end();
  res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server.' : err.expose !== false && err.message ? err.message : 'Bad request.' });
});

/* Serve the built React app (frontend/dist). */
const dist = path.join(__dirname, '..', 'frontend', 'dist');
/* The link sent to the Module 1.3 site users: http://<portal>/ot opens the OT Recovery sign-in page. */
app.get(['/ot', '/ot/'], (req, res) => res.redirect('/#/ot'));
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.listen(PORT, () => {
  console.log(`DSS Portal running on http://localhost:${PORT}`);
  m3.start(); // Module 3 (Control Tower) starts with the portal
});

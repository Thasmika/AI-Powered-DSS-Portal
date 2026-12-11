/**
 * Module 1.4 - Weekly Inventory Reconciliation API (/api/recon, behind requireAuth in server.js).
 * Runs inside the portal like every other module: no extra program to start.
 *
 * Uploaded reports are kept in memory per signed-in user (dropped after 12 idle hours) and never written to disk.
 * They are read in worker threads (readWorker.js) so large files do not slow the portal for others.
 * A finished run is saved in SQLite (db.js), one result per year + week.
 */
const path = require('path');
const crypto = require('crypto');
const { Worker } = require('worker_threads');
const express = require('express');
const multer = require('multer');
const { rateLimit } = require('../rateLimit');
const engine = require('./engine');
const db = require('./db');
const { mainRows, intimoRows, weekMeta, savedRows } = require('./summary');

const { CLIENT_TYPES, CLIENTS, INTIMO, KORBER_CODES, DEFAULT_TOL } = engine;
const MAX_MB = Number(process.env.RECON_MAX_UPLOAD_MB) || 100;
const IDLE_MS = 12 * 3600 * 1000;

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 } });

/* ------------------------------------------------------------------ per-user state and background jobs */

const SESSIONS = new Map(); // username -> { files: Map(id -> file), last, seen }
const JOBS = new Map(); // id -> job (owner = username)
const id = (n = 12) => crypto.randomBytes(n).toString('hex').slice(0, n);

function session(user) {
  const now = Date.now();
  for (const [u, s] of SESSIONS) if (now - s.seen > IDLE_MS) SESSIONS.delete(u);
  for (const [j, v] of JOBS) if (now - v.started > IDLE_MS) JOBS.delete(j);
  let s = SESSIONS.get(user);
  if (!s) SESSIONS.set(user, (s = { files: new Map(), last: null, seen: now }));
  s.seen = now;
  return s;
}

function newJob(owner, extra) {
  const job = { id: id(), owner, state: 'running', started: Date.now(), error: null, result: null, ...extra };
  JOBS.set(job.id, job);
  return job;
}

class Fail extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** At most 2 reports are read at the same time (CPU and memory). */
let reading = 0;
const queue = [];
function readInWorker(data, name, kind, mapping, onProgress) {
  return new Promise((resolve, reject) => {
    const start = () => {
      reading++;
      const w = new Worker(path.join(__dirname, 'readWorker.js'), { workerData: { buf: data, name, kind, mapping } });
      let finished = false;
      const done = (fn, v) => {
        if (finished) return;
        finished = true;
        reading--;
        if (queue.length) queue.shift()();
        fn(v);
      };
      w.on('message', (m) => {
        if (m.progress) onProgress && onProgress(m.progress);
        else if (m.done) done(resolve, m.done);
        else if (m.error) done(reject, new Error(m.error));
      });
      w.on('error', (e) => done(reject, e));
      w.on('exit', (code) => done(reject, new Error(code ? 'The file is too large or damaged to read.' : 'Reading stopped.')));
    };
    reading < 2 ? start() : queue.push(start);
  });
}

/* ------------------------------------------------------------------ helpers */

function info(fid, f) {
  let qty = null;
  for (const c of ['Actual Qty', 'Total stock', 'Total Stock', 'On Hand Qty (Sum)', 'Physical inventory']) {
    const arr = f.table.cols[c];
    if (arr) {
      qty = arr.reduce((s, v) => {
        const n = Number(v);
        return s + (v !== null && v !== '' && Number.isFinite(n) ? n : 0);
      }, 0);
      break;
    }
  }
  const dl = (f.table.cols['Downloaded Date'] || []).find((v) => v !== null && v !== undefined) ?? null;
  return { id: fid, name: f.name, kind: f.kind, type: f.type, rows: f.table.n, qty, downloaded: dl };
}

function requirements() {
  const cfgs = [...CLIENTS, INTIMO];
  const client = cfgs.map((c) => ({ type: c.client, label: CLIENT_TYPES[c.client], report: `${c.site} ${c.customer}` }));
  const korber = KORBER_CODES.map((code) => {
    const used = [...new Set(cfgs.filter((c) => c.korber.includes(code)).map((c) => `${c.site} ${c.customer}`))];
    return { type: code, label: `Korber 3PL ${code}`, report: used.join(' / ') };
  });
  return { client, korber };
}

const round3 = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);

function varianceJson(r, notes, onlyIssues, limit) {
  if (!r || !r.table) throw new Fail(404, 'No variance lines for this report.');
  const all = engine.tableRows(r);
  const ST = 4; // Status column
  const issues = all.filter((x) => x[ST] !== 'No Issue');
  const rows = (onlyIssues ? issues : all).slice(0, Math.max(1, Math.min(limit, 5000)));
  return { columns: engine.tableColumns(r), rows: rows.map((x) => x.map(round3)), total: all.length, issues: issues.length, notes };
}

function cleanRemarks(remarks) {
  if (!remarks || typeof remarks !== 'object' || Array.isArray(remarks)) return {};
  const entries = Object.entries(remarks);
  if (entries.length > 100) throw new Fail(400, 'Too many remarks.');
  return Object.fromEntries(entries.map(([k, v]) => [String(k).slice(0, 100), String(v ?? '').slice(0, 1000)]));
}

function yearWeek(req) {
  const year = Number(req.params.year);
  const week = Number(req.params.week);
  if (!Number.isInteger(year) || !Number.isInteger(week)) throw new Fail(400, 'Check the year and week number.');
  return [year, week];
}

/** Everything the browser needs to build the Excel report (built in the browser, like the other modules). */
function exportData(meta, rows, irows, results, intimo, remarks) {
  const notes = [...results, intimo].flatMap((r) => (r.notes || []).map((n) => [`${r.site} ${r.customer} (${r.rid})`, n]));
  for (const w of meta.warnings || []) notes.push(['General', w]);
  const sheets = [...results, intimo]
    .filter((r) => r.status === 'ok' && r.table)
    .map((r) => ({ name: r.rid.replace(/_/g, ' ').slice(0, 31), columns: engine.tableColumns(r), rows: engine.tableRows(r) }));
  return { fileName: `Weekly Inventory Reconciliation - Week ${meta.week} ${meta.year}.xlsx`, meta, rows, irows, remarks, notes, sheets };
}

/* ------------------------------------------------------------------ jobs and state */

router.get('/jobs/:id', (req, res) => {
  const j = JOBS.get(req.params.id);
  if (!j || j.owner !== req.user.username) throw new Fail(404, 'This job is no longer available. Please try again.');
  const { owner, ...rest } = j; // eslint-disable-line no-unused-vars
  res.json({ ...rest, elapsed: Math.round((Date.now() - j.started) / 100) / 10 });
});

router.get('/state', (req, res) => {
  const s = session(req.user.username);
  let history = [];
  try {
    history = db.listRuns().reverse().map((r) => `${r.year}-W${String(r.week).padStart(2, '0')}`);
  } catch {
    /* saved weeks unavailable (old Node.js): uploading and running still work */
  }
  res.json({
    files: [...s.files].map(([fid, f]) => info(fid, f)),
    client_types: CLIENT_TYPES, korber_codes: KORBER_CODES, requirements: requirements(),
    mapping_pairs: engine.loadSoLiMapping().size, history, default_tol: DEFAULT_TOL,
    // the week these uploads were last reconciled as (the page offers "Start a new week")
    last_run: s.last ? { year: s.last.meta.year, week: s.last.meta.week, saved: s.last.saved } : null,
  });
});

/** Start the next week: drops this user's uploaded files and the last run (saved weeks stay saved). */
router.post('/new-week', (req, res) => {
  const s = session(req.user.username);
  s.files.clear();
  s.last = null;
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ uploads */

const uploadLimit = rateLimit({
  windowMs: 10 * 60 * 1000, max: 200, key: (req) => req.user?.username,
  message: 'Too many uploads. Please wait a few minutes and try again.',
});

function receive(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return next(new Fail(413, `The file is larger than ${MAX_MB} MB.`));
    if (err) return next(new Fail(400, 'Upload failed. Please try again.'));
    if (!req.file) return next(new Fail(400, 'Choose a file to upload.'));
    next();
  });
}

const fileName = (f) => path.basename(Buffer.from(f.originalname || 'upload', 'latin1').toString('utf8')) || 'upload';

router.post('/files/:kind', uploadLimit, receive, (req, res) => {
  const { kind } = req.params;
  if (kind !== 'client' && kind !== 'korber') throw new Fail(400, 'kind must be client or korber');
  const user = req.user.username;
  const s = session(user);
  const data = req.file.buffer;
  const name = fileName(req.file);
  const job = newJob(user, { type: 'upload', name, phase: 'Opening workbook', rows: 0, total: 0, size: data.length });
  const digest = crypto.createHash('md5').update(data).digest('hex');
  readInWorker(data, name, kind, false, (p) => Object.assign(job, { phase: p.phase, rows: p.rows, total: p.total }))
    .then(({ type, table }) => {
      const fid = id(10);
      const f = { name, kind, type, table, digest };
      s.files.set(fid, f);
      Object.assign(job, { state: 'done', phase: 'Done', result: info(fid, f) });
    })
    .catch((e) => Object.assign(job, { state: 'error', error: `Could not read '${name}': ${e.message}` }));
  res.json({ job: job.id });
});

router.patch('/files/:fid', (req, res) => {
  const { files } = session(req.user.username);
  const f = files.get(req.params.fid);
  if (!f) throw new Fail(404, 'File not found. Upload it again.');
  const type = req.body?.type || null;
  if (type && !CLIENT_TYPES[type] && !KORBER_CODES.includes(type)) throw new Fail(400, 'Unknown report type.');
  f.type = type;
  res.json(info(req.params.fid, f));
});

router.delete('/files/:fid', (req, res) => {
  session(req.user.username).files.delete(req.params.fid);
  res.json({ ok: true });
});

router.delete('/files', (req, res) => {
  const { files } = session(req.user.username);
  const { kind } = req.query;
  for (const [k, f] of [...files]) if (!kind || f.kind === kind) files.delete(k);
  res.json({ ok: true });
});

router.post(
  '/mapping',
  uploadLimit,
  receive,
  wrap(async (req, res) => {
    let table;
    try {
      ({ table } = await readInWorker(req.file.buffer, fileName(req.file), 'client', true));
    } catch (e) {
      throw new Fail(422, `Could not read mapping file: ${e.message}`);
    }
    if (table.columns.length < 2) throw new Fail(422, 'Mapping file needs two columns: Shipping SO Line, PRD SO LI');
    res.json({ pairs: engine.saveSoLiMapping(table) });
  })
);

/* ------------------------------------------------------------------ run */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

router.post('/run', (req, res) => {
  const b = req.body || {};
  const year = Number(b.year);
  const week = Number(b.week);
  const tol = b.tol === undefined || b.tol === '' ? DEFAULT_TOL : Number(b.tol);
  const save = b.save !== false;
  const reportDate = typeof b.report_date === 'string' ? b.report_date.slice(0, 10) : '';
  if (!(Number.isInteger(year) && year >= 2000 && year <= 2100 && Number.isInteger(week) && week >= 1 && week <= 53))
    throw new Fail(400, 'Check the year and week number.');
  if (!(tol >= 0 && tol <= 1000)) throw new Fail(400, 'Tolerance must be between 0 and 1000.');
  const user = req.user.username;
  const s = session(user);
  const files = [...s.files.values()]; // a snapshot: uploads may still be arriving
  if (!files.length) throw new Fail(400, 'Upload the reports first.');
  const steps = [...CLIENTS, INTIMO].map((c) => ({ rid: c.rid, site: c.site, customer: c.customer, state: 'pending', qty: null, lines: null }));
  const job = newJob(user, { type: 'run', steps, phase: 'Preparing reports' });
  const byRid = Object.fromEntries(steps.map((x) => [x.rid, x]));

  const progress = async (rid, phase, r) => {
    const x = byRid[rid];
    if (phase === 'start') {
      x.state = 'running';
      job.phase = `Reconciling ${x.site} ${x.customer}`;
      return;
    }
    x.state = r.status === 'ok' ? 'done' : 'missing';
    [x.qty, x.lines] = r.status === 'ok' ? [engine.variance(r), engine.varianceLines(r)] : [null, null];
    if (r.rid === 'OFC_MACTFG' && r.extra_rows.length) {
      const [, cp, cpl, hp, hpl] = r.extra_rows[r.extra_rows.length - 1];
      [x.qty, x.lines] = [cp + hp, cpl + hpl];
    }
    await sleep(150); // lets the page show each step even when it is instant
  };

  (async () => {
    try {
      const { results, intimo, warnings } = await engine.run(files, tol, progress);
      job.phase = 'Building summary';
      let prev = null;
      let saveError = null;
      try {
        prev = db.loadPrevious(year, week);
      } catch (e) {
        saveError = e.message;
      }
      const meta = weekMeta(year, week, reportDate, prev, warnings);
      const rows = mainRows(results, prev);
      const irows = intimoRows(intimo, prev);
      let saved = false;
      if (save && !saveError) {
        job.phase = 'Saving to database';
        try {
          db.saveRun({ year, week, reportDate, results, intimo, rows, irows, files, warnings, tolerance: tol });
          saved = true;
        } catch (e) {
          saveError = e.message;
        }
      }
      if (saveError) warnings.push(`Not saved: ${saveError}`);
      s.last = { saved, meta, rows, irows, results: Object.fromEntries([...results, intimo].map((r) => [r.rid, r])), order: results, intimo };
      Object.assign(job, {
        state: 'done',
        phase: 'Done',
        result: { meta, rows, intimo: irows, warnings, ran_at: new Date().toISOString().slice(0, 19), saved },
      });
    } catch (e) {
      Object.assign(job, { state: 'error', error: e.message || String(e) });
    }
  })();
  res.json({ job: job.id });
});

router.get('/variance/:rid', (req, res) => {
  const r = session(req.user.username).last?.results?.[req.params.rid];
  if (!r || !r.table) throw new Fail(404, 'Run the reconciliation first.');
  res.json(varianceJson(r, r.notes, req.query.only_issues !== 'false', Number(req.query.limit) || 1000));
});

router.post('/remarks', (req, res) => {
  const { last } = session(req.user.username);
  if (!last) throw new Fail(400, 'Run the reconciliation first.');
  if (!last.saved) return res.json({ saved: 0 });
  res.json({ saved: db.saveRemarks(last.meta.year, last.meta.week, cleanRemarks(req.body?.remarks)) });
});

router.post('/export', (req, res) => {
  const { last } = session(req.user.username);
  if (!last) throw new Fail(400, 'Run the reconciliation first.');
  const rem = cleanRemarks(req.body?.remarks);
  if (last.saved && Object.keys(rem).length) db.saveRemarks(last.meta.year, last.meta.week, rem);
  res.json(exportData(last.meta, last.rows, last.irows, last.order, last.intimo, rem));
});

/* ------------------------------------------------------------------ saved weeks */

router.get('/runs', (req, res) => res.json({ runs: db.listRuns() }));

function saved(year, week) {
  const run = db.getRun(year, week);
  if (!run) throw new Fail(404, `Week ${week} ${year} is not saved.`);
  const prev = db.loadPrevious(year, week);
  const meta = weekMeta(year, week, run.report_date || '', prev, run.warnings);
  return { run, meta, ...savedRows(run, prev) };
}

router.get('/runs/:year/:week', (req, res) => {
  const { run, meta, rows, irows } = saved(...yearWeek(req));
  res.json({ meta, rows, intimo: irows, warnings: run.warnings, ran_at: run.ran_at, saved: true, files: run.files, tolerance: run.tolerance });
});

router.get('/runs/:year/:week/variance/:rid', (req, res) => {
  const [year, week] = yearWeek(req);
  const run = db.getRun(year, week);
  if (!run) throw new Fail(404, `Week ${week} ${year} is not saved.`);
  const vt = db.varianceTable(run.id, req.params.rid);
  const notes = run.summary.find((s) => s.rid === req.params.rid)?.notes || [];
  res.json(varianceJson(vt && { client_label: vt.label, table: vt.table }, notes, req.query.only_issues !== 'false', Number(req.query.limit) || 1000));
});

router.post('/runs/:year/:week/remarks', (req, res) => {
  const [year, week] = yearWeek(req);
  if (!db.getRun(year, week)) throw new Fail(404, `Week ${week} ${year} is not saved.`);
  res.json({ saved: db.saveRemarks(year, week, cleanRemarks(req.body?.remarks)) });
});

router.post('/runs/:year/:week/export', (req, res) => {
  const [year, week] = yearWeek(req);
  const { run, meta, rows, irows } = saved(year, week);
  const rem = cleanRemarks(req.body?.remarks);
  if (Object.keys(rem).length) db.saveRemarks(year, week, rem);
  const results = [];
  let intimo = null;
  for (const s of run.summary) {
    if (s.section === 'intimo' && intimo) continue;
    const vt = s.status === 'ok' ? db.varianceTable(run.id, s.rid) : null;
    const r = { rid: s.rid, site: s.site, customer: s.customer, status: s.status, client_label: s.client_label || 'Client', table: vt?.table || null, notes: s.notes };
    if (s.section === 'intimo') intimo = r;
    else results.push(r);
  }
  if (!intimo) intimo = { ...INTIMO, status: 'both_missing', table: null, notes: [] };
  res.json(exportData(meta, rows, irows, results, intimo, rem));
});

router.delete('/runs/:year/:week', (req, res) => {
  if (req.user.role !== 'admin') throw new Fail(403, 'Only an admin can remove a saved week.');
  const [year, week] = yearWeek(req);
  if (!db.deleteRun(year, week)) throw new Fail(404, `Week ${week} ${year} is not saved.`);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ AI Assistant context */

/** Short text for the portal's AI Assistant: the week being viewed (or the latest saved one) and the saved weeks. */
function contextText(year, week) {
  const lst = db.listRuns();
  if (!lst.length) return 'No week has been reconciled and saved yet.';
  const pick = lst.find((x) => x.year === year && x.week === week);
  const shown = pick || lst[0];
  const { meta, rows, irows } = saved(shown.year, shown.week);
  const f = (v) => (typeof v === 'number' ? Math.round(v).toLocaleString('en-US') : v || '-');
  const lines = [
    `${pick ? 'THE USER IS VIEWING SAVED WEEK' : 'LATEST SAVED WEEK'}: Week ${meta.week} ${meta.year}, report date ${meta.report_date_label || '-'}. ` +
      `Columns: site, customer, client qty/lines, Korber qty/lines, Client+ qty/lines, Korber+ qty/lines, variance this week qty/lines, variance previous week (week ${meta.prev_week}) qty/lines, remark.`,
  ];
  for (const r of [...rows, ...irows]) {
    const name = r.category || r.customer;
    if (r.status !== 'ok') {
      lines.push(`- ${r.site} ${name}: ${r.cur_qty}${r.remark ? ` (${r.remark})` : ''}`);
      continue;
    }
    lines.push(
      `- ${r.site} ${name}: client ${f(r.client_qty)}/${r.client_lines}, Korber ${f(r.hj_qty)}/${r.hj_lines}, Client+ ${f(r.client_plus)}/${r.client_plus_lines}, ` +
        `Korber+ ${f(r.hj_plus)}/${r.hj_plus_lines}, variance ${f(r.cur_qty)}/${r.cur_lines}, previous ${f(r.prev_qty)}/${r.prev_lines || '-'}${r.remark ? `, remark: ${r.remark}` : ''}`
    );
  }
  lines.push(`SAVED WEEKS: ${lst.slice(0, 20).map((x) => `Week ${x.week} ${x.year} (report date ${x.report_date || '-'})`).join(', ')}`);
  return lines.join('\n');
}

/* ------------------------------------------------------------------ errors as { error } */

// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500 && !err.status) console.error('[recon]', err);
  res.status(status).json({ error: status >= 500 && !err.status ? 'Something went wrong in Inventory Reconciliation. Please try again.' : err.message });
});

module.exports = router;
module.exports.contextText = contextText;

/**
 * Module 1.4 - saved weeks, in SQLite (<data>/inventory-recon/dss_reconciliation.db), using Node's built-in
 * node:sqlite (Node.js 22.13 or newer; no extra package). One saved result per (year, week); running the same
 * week again replaces it. Uploaded files are never stored - only what the analysis produced:
 *   runs            year, week, report date, when it ran, tolerance, warnings
 *   run_files       names / recognised type / row count of the uploaded files
 *   summary         every row of the summary tables (main + Intimo) with all quantities, lines and the remark
 *   variance_lines  every compared key per report: Korber qty, client qty, variance, status
 */
const fs = require('fs');
const { dataPath } = require('../paths');

const DB_PATH = dataPath('inventory-recon', 'dss_reconciliation.db');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY, year INTEGER NOT NULL, week INTEGER NOT NULL, report_date TEXT, ran_at TEXT NOT NULL,
    tolerance REAL, warnings TEXT, UNIQUE (year, week)
);
CREATE TABLE IF NOT EXISTS run_files (
    run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE, kind TEXT NOT NULL, file_name TEXT NOT NULL,
    report_type TEXT, row_count INTEGER
);
CREATE TABLE IF NOT EXISTS summary (
    run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE, section TEXT NOT NULL, sort_order INTEGER NOT NULL,
    rid TEXT NOT NULL, category TEXT, site TEXT, customer TEXT, status TEXT, client_label TEXT,
    client_qty REAL, client_lines INTEGER, korber_qty REAL, korber_lines INTEGER,
    client_plus REAL, client_plus_lines INTEGER, korber_plus REAL, korber_plus_lines INTEGER,
    variance_qty REAL, variance_lines INTEGER, remark TEXT, notes TEXT,
    PRIMARY KEY (run_id, section, sort_order)
);
CREATE TABLE IF NOT EXISTS variance_lines (
    run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE, rid TEXT NOT NULL, unique_code TEXT NOT NULL,
    korber_qty REAL, client_qty REAL, variance REAL, status TEXT, common_so_line TEXT, so_line_remark TEXT
);
CREATE INDEX IF NOT EXISTS ix_variance_run ON variance_lines (run_id, rid);
`;

let db = null;
function open() {
  if (db) return db;
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require('node:sqlite'));
  } catch {
    const e = new Error(`Saved weeks need Node.js 22.13 or newer on the portal server (this one runs ${process.version}). Update Node.js and restart the portal.`);
    e.status = 503;
    throw e;
  }
  fs.mkdirSync(dataPath('inventory-recon'), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 30000; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

const plain = (o) => (o ? { ...o } : o);
const all = (sql, ...p) => open().prepare(sql).all(...p).map(plain);
const get = (sql, ...p) => plain(open().prepare(sql).get(...p));

function tx(fn) {
  const d = open();
  d.exec('BEGIN IMMEDIATE');
  try {
    const out = fn(d);
    d.exec('COMMIT');
    return out;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}

const num = (v) => (v === null || v === undefined || typeof v !== 'number' ? null : v);
const int = (v) => (v === null || v === undefined || typeof v !== 'number' ? null : Math.trunc(v));

function localIso(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Saves a finished run, replacing any earlier result for the same year and week. Returns the run id. */
function saveRun({ year, week, reportDate, results, intimo, rows, irows, files, warnings, tolerance }) {
  return tx((d) => {
    d.prepare('DELETE FROM runs WHERE year = ? AND week = ?').run(year, week);
    const runId = Number(
      d.prepare('INSERT INTO runs (year, week, report_date, ran_at, tolerance, warnings) VALUES (?, ?, ?, ?, ?, ?)')
        .run(year, week, reportDate || null, localIso(), tolerance, JSON.stringify(warnings || [])).lastInsertRowid
    );
    const fi = d.prepare('INSERT INTO run_files VALUES (?, ?, ?, ?, ?)');
    for (const f of files) fi.run(runId, f.kind, f.name, f.type || null, f.table.n);

    const si = d.prepare(`INSERT INTO summary VALUES (${new Array(21).fill('?').join(', ')})`);
    const srow = (section, i, rid, category, r) => {
      const ok = r.status === 'ok';
      si.run(
        runId, section, i, rid, category, r.site ?? null, r.customer ?? null, r.status ?? null, r.client_label ?? null,
        num(r.client_qty), int(r.client_lines), num(r.hj_qty), int(r.hj_lines), num(r.client_plus), int(r.client_plus_lines),
        num(r.hj_plus), int(r.hj_plus_lines), ok ? num(r.cur_qty) : null, ok ? int(r.cur_lines) : null, r.remark || '',
        JSON.stringify(r.notes || [])
      );
    };
    rows.forEach((r, i) => srow('main', i, r.rid, null, r));
    irows.forEach((r, i) => srow('intimo', i, intimo.rid, r.category, { ...r, client_label: intimo.client_label }));

    const vi = d.prepare('INSERT INTO variance_lines VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const r of [...results, intimo]) {
      if (r.status !== 'ok' || !r.table?.length) continue;
      for (const x of r.table) vi.run(runId, r.rid, String(x.code), x.hj, x.cl, x.v, x.st, x.common || null, x.remark || null);
    }
    return runId;
  });
}

/** Remarks typed in the summary (key = report id for main rows, category for Intimo rows). */
function saveRemarks(year, week, remarks) {
  return tx((d) => {
    const row = d.prepare('SELECT id FROM runs WHERE year = ? AND week = ?').get(year, week);
    if (!row) return 0;
    const up = d.prepare(
      "UPDATE summary SET remark = ? WHERE run_id = ? AND ((section = 'main' AND rid = ?) OR (section = 'intimo' AND category = ?))"
    );
    let n = 0;
    for (const [key, text] of Object.entries(remarks)) n += Number(up.run(text, row.id, key, key).changes);
    return n;
  });
}

/** The saved run just before (year, week), in the shape the summary's 'previous week' column needs. */
function loadPrevious(year, week) {
  const run = get('SELECT * FROM runs WHERE (year < ?) OR (year = ? AND week < ?) ORDER BY year DESC, week DESC LIMIT 1', year, year, week);
  if (!run) return null;
  const out = { year: run.year, week: run.week, report_date: run.report_date, rows: {}, intimo: {} };
  for (const s of all('SELECT * FROM summary WHERE run_id = ? ORDER BY section, sort_order', run.id)) {
    if (s.section === 'main') out.rows[s.rid] = { status: s.status, qty: s.variance_qty || 0, lines: s.variance_lines || 0 };
    else if (s.status === 'ok') out.intimo[s.category] = { qty: s.variance_qty, lines: s.variance_lines };
  }
  return out;
}

function listRuns() {
  return all(`SELECT r.id, r.year, r.week, r.report_date, r.ran_at,
      (SELECT COUNT(*) FROM run_files f WHERE f.run_id = r.id) AS files,
      (SELECT COUNT(*) FROM variance_lines v WHERE v.run_id = r.id) AS variance_lines,
      (SELECT SUM(s.variance_qty) FROM summary s WHERE s.run_id = r.id AND s.section = 'main' AND s.status = 'ok') AS total_qty,
      (SELECT SUM(s.variance_lines) FROM summary s WHERE s.run_id = r.id AND s.section = 'main' AND s.status = 'ok') AS total_lines,
      ((SELECT COUNT(*) FROM summary s WHERE s.run_id = r.id AND s.section = 'main' AND s.status <> 'ok') +
       EXISTS(SELECT 1 FROM summary s WHERE s.run_id = r.id AND s.section <> 'main' AND s.status <> 'ok')) AS not_received
    FROM runs r ORDER BY r.year DESC, r.week DESC`);
}

function getRun(year, week) {
  const run = get('SELECT * FROM runs WHERE year = ? AND week = ?', year, week);
  if (!run) return null;
  run.warnings = JSON.parse(run.warnings || '[]');
  run.files = all('SELECT kind, file_name, report_type, row_count FROM run_files WHERE run_id = ? ORDER BY kind, file_name', run.id);
  run.summary = all('SELECT * FROM summary WHERE run_id = ? ORDER BY section, sort_order', run.id);
  for (const s of run.summary) s.notes = JSON.parse(s.notes || '[]');
  return run;
}

/** The saved variance lines of one report, in the engine's table shape. */
function varianceTable(runId, rid) {
  const label = get('SELECT client_label FROM summary WHERE run_id = ? AND rid = ? LIMIT 1', runId, rid);
  if (!label) return null;
  const rows = all(
    'SELECT unique_code, korber_qty, client_qty, variance, status, common_so_line, so_line_remark FROM variance_lines WHERE run_id = ? AND rid = ? ORDER BY rowid',
    runId, rid
  );
  const intimo = rows.some((r) => r.common_so_line !== null);
  return {
    label: label.client_label || 'Client',
    table: rows.map((r) => {
      const x = { code: r.unique_code, hj: r.korber_qty, cl: r.client_qty, v: r.variance, st: r.status };
      if (intimo) Object.assign(x, { common: r.common_so_line ?? '', remark: r.so_line_remark ?? '' });
      return x;
    }),
  };
}

function deleteRun(year, week) {
  return tx((d) => Number(d.prepare('DELETE FROM runs WHERE year = ? AND week = ?').run(year, week).changes) > 0);
}

module.exports = { saveRun, saveRemarks, loadPrevious, listRuns, getRun, varianceTable, deleteRun, DB_PATH };

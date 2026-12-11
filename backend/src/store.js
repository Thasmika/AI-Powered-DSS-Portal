/**
 * File-based storage in backend/data (kept private, not committed):
 *   settings.json  - capacities, margins, rates, min. commitment table
 *   reports.json   - every generated report (one per report date)
 * Trend lines = history seeded from the old Result Report (seed/trends.json)
 * merged with the utilization of every uploaded report (uploads win on the same date).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const defaults = require('./defaults');

const { DATA_DIR: DATA } = require('./paths');
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const REPORTS_FILE = path.join(DATA, 'reports.json');
const SEED_FILE = path.join(__dirname, '..', 'seed', 'trends.json');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
}

/* ---------- settings ---------- */
/**
 * One-time updates of settings saved before a rule changed (each runs once, then is listed in `migrations`).
 *   2026-12-cbm-flow: Demand fluctuation + Honeycomb rate for India is 3%; SPAR WH is part of the Sri Lanka
 *                     Total row (as in the DC Utilization Report); Summary rules for the 4-step flow.
 */
function migrate(s) {
  const done = new Set(s.migrations || []);
  let changed = false;
  if (!done.has('2026-12-cbm-flow')) {
    for (const site of s.india || []) if (site.key === 'INDIA' && !Number(site.margin)) site.margin = 0.03;
    for (const site of s.srilanka || []) if (site.key === 'LPSP') site.inTotal = true;
    done.add('2026-12-cbm-flow');
    changed = true;
  }
  if (!s.summaryRules) {
    s.summaryRules = JSON.parse(JSON.stringify(defaults.summaryRules));
    changed = true;
  }
  s.migrations = [...done];
  return changed;
}

function getSettings() {
  const s = readJson(SETTINGS_FILE, null);
  if (s) {
    if (migrate(s)) writeJson(SETTINGS_FILE, s);
    return s;
  }
  const fresh = JSON.parse(JSON.stringify(defaults));
  fresh.migrations = ['2026-12-cbm-flow'];
  writeJson(SETTINGS_FILE, fresh);
  return fresh;
}
function saveSettings(next) {
  writeJson(SETTINGS_FILE, next);
  return next;
}

/* ---------- reports ---------- */
const loadReports = () => readJson(REPORTS_FILE, []);

function listReports() {
  return loadReports()
    .map((r) => ({
      id: r.id,
      reportDate: r.reportDate,
      fileName: r.fileName,
      uploadedBy: r.uploadedBy,
      uploadedAt: r.uploadedAt,
      slIndex: r.result.srilanka.index,
      malaysiaIndex: r.result.malaysia.index,
      indonesiaIndex: r.result.indonesia.index,
      indiaIndex: r.result.india.index,
      warnings: (r.warnings || []).length + (r.result.warnings || []).length,
    }))
    .sort((a, b) => (a.reportDate < b.reportDate ? 1 : a.reportDate > b.reportDate ? -1 : b.uploadedAt.localeCompare(a.uploadedAt)));
}

const getReport = (id) => loadReports().find((r) => r.id === id) || null;

/** Saves a report. An existing report for the same date is replaced. */
function saveReport(rec) {
  const reports = loadReports();
  const replaced = reports.find((r) => r.reportDate === rec.reportDate) || null;
  const next = reports.filter((r) => r.reportDate !== rec.reportDate);
  const full = { ...rec, id: crypto.randomUUID() };
  next.push(full);
  writeJson(REPORTS_FILE, next);
  return { report: full, replaced: !!replaced };
}

function deleteReport(id) {
  const reports = loadReports();
  const next = reports.filter((r) => r.id !== id);
  if (next.length === reports.length) return false;
  writeJson(REPORTS_FILE, next);
  return true;
}

/* ---------- trends ---------- */
let seedCache = null;
const seed = () => (seedCache ||= readJson(SEED_FILE, { series: {} }).series || {});

/** All trend series up to (and including) `untilDate`, as { key: [[date, value], ...] }. */
function getTrends(untilDate) {
  const map = {};
  for (const [key, pts] of Object.entries(seed())) {
    map[key] = new Map(pts);
  }
  for (const r of loadReports()) {
    for (const [key, v] of Object.entries(r.result.trendPoints || {})) {
      (map[key] ||= new Map()).set(r.reportDate, v);
    }
  }
  const out = {};
  for (const [key, m] of Object.entries(map)) {
    out[key] = [...m.entries()].filter(([d]) => !untilDate || d <= untilDate).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  }
  return out;
}

module.exports = { getSettings, saveSettings, listReports, getReport, saveReport, deleteReport, getTrends };

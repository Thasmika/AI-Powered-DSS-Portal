/**
 * Module 1.3 - OT Recovery, Claim & Demurrage: data in <data>/ot-recovery/ot.json (persistent Docker volume).
 *
 *   months:  [{ period: 'YYYY-MM', reportDate, locked, createdBy, createdAt, sites: [{ code, person, service }] }]
 *   entries: { 'YYYY-MM|SITE': { revenue, claim_*, demurrage*, staff_ot … security, updatedBy, updatedByName, updatedAt } }
 *   audit:   newest last, capped at AUDIT_MAX rows
 *
 * Every month stands alone (months share no figures). On first start the 76 months of the old Excel
 * workbook (Aug 2020 - Dec 2026, history.json) are loaded. The next month's table is created
 * automatically on the last day of each month, copying the sites and people of the month before.
 */
const fs = require('fs');
const path = require('path');
const { dataPath } = require('../paths');
const { FIELDS_NUM, FIELDS_TXT, monthLabel, nextPeriod, monthEnd } = require('./shared');

const FILE = dataPath('ot-recovery', 'ot.json');
const AUDIT_MAX = 20000;
const LEGACY = ['reported_total', 'revenue_note', 'reason_note']; // only on imported history

let db = null;

function seed() {
  const h = JSON.parse(fs.readFileSync(path.join(__dirname, 'history.json'), 'utf8'));
  const now = new Date().toISOString();
  const data = {
    months: h.months.map((m) => ({ period: m.period, reportDate: m.report_date, locked: !!m.locked, createdBy: 'import', createdAt: now, sites: m.sites.map((s) => ({ code: s.code, person: s.person || '', service: !!s.service })) })),
    entries: {},
    audit: [],
  };
  for (const e of h.entries) {
    const rec = {};
    for (const f of [...FIELDS_NUM, ...FIELDS_TXT, ...LEGACY]) if (e[f] != null) rec[f] = e[f];
    data.entries[`${e.period}|${e.site}`] = rec;
  }
  console.log(`Module 1.3: imported ${data.months.length} months of OT Recovery history (${h.source}).`);
  return data;
}

function load() {
  if (db) return db;
  try {
    db = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    db = seed();
    persist();
  }
  return db;
}
function persist() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(db));
  fs.renameSync(`${FILE}.tmp`, FILE);
}

function audit(user, action, o = {}) {
  const d = load();
  d.audit.push({
    at: new Date().toISOString(),
    who: user ? user.fullName || user.username : 'System',
    action,
    period: o.period || null,
    site: o.site || null,
    field: o.field || null,
    old: o.old == null ? null : String(o.old),
    new: o.new == null ? null : String(o.new),
  });
  if (d.audit.length > AUDIT_MAX) d.audit.splice(0, d.audit.length - AUDIT_MAX);
}

const findMonth = (period) => load().months.find((m) => m.period === period) || null;

const listMonths = () =>
  load()
    .months.slice()
    .sort((a, b) => b.period.localeCompare(a.period))
    .map((m) => ({ period: m.period, reportDate: m.reportDate, locked: m.locked, label: monthLabel(m.period) }));

function getMonth(period) {
  const m = findMonth(period);
  if (!m) return null;
  const entries = {};
  for (const s of m.sites) {
    const e = load().entries[`${period}|${s.code}`];
    if (e) entries[s.code] = e;
  }
  return { ...m, label: monthLabel(period), entries };
}

/** Saves one white cell. Returns the site's entry. Throws { status, message } for refusals. */
function saveCell(period, site, field, rawValue, user) {
  const m = findMonth(period);
  if (!m) throw Object.assign(new Error('That month does not exist.'), { status: 404 });
  if (!m.sites.some((s) => s.code === site)) throw Object.assign(new Error('That site is not in this month.'), { status: 404 });
  if (m.locked) throw Object.assign(new Error(`${monthLabel(period)} is locked. Ask the administrator to unlock it.`), { status: 423 });
  let value;
  if (FIELDS_NUM.includes(field)) {
    if (rawValue === '' || rawValue == null) value = null;
    else {
      const n = Number(String(rawValue).replace(/,/g, '').trim());
      if (!Number.isFinite(n)) throw Object.assign(new Error('Enter a number, for example 125000.50'), { status: 400 });
      if (n < 0) throw Object.assign(new Error('Amounts cannot be negative.'), { status: 400 });
      value = Math.round(n * 100) / 100;
    }
  } else if (FIELDS_TXT.includes(field)) {
    value = rawValue == null ? null : String(rawValue).trim().slice(0, 2000) || null;
  } else {
    throw Object.assign(new Error('That cell cannot be edited.'), { status: 400 });
  }
  const d = load();
  const key = `${period}|${site}`;
  const e = { ...(d.entries[key] || {}) };
  const old = e[field] ?? null;
  if (value == null) delete e[field];
  else e[field] = value;
  e.updatedBy = user.username;
  e.updatedByName = user.fullName || user.username;
  e.updatedAt = new Date().toISOString();
  d.entries[key] = e;
  if (old !== value) audit(user, 'cell_changed', { period, site, field, old, new: value });
  persist();
  return e;
}

function setLocked(period, locked, user) {
  const m = findMonth(period);
  if (!m) return null;
  m.locked = !!locked;
  audit(user, locked ? 'month_locked' : 'month_unlocked', { period });
  persist();
  return getMonth(period);
}

/** Replaces the columns of an open month. A site that already has figures cannot be removed. */
function setSites(period, list, user) {
  const m = findMonth(period);
  if (!m) throw Object.assign(new Error('That month does not exist.'), { status: 404 });
  if (m.locked) throw Object.assign(new Error('Unlock the month before changing its sites.'), { status: 423 });
  if (!Array.isArray(list) || !list.length) throw Object.assign(new Error('Keep at least one site.'), { status: 400 });
  const sites = list.map((s) => ({ code: String(s.code || '').trim().toUpperCase(), person: String(s.person || '').trim().slice(0, 60), service: !!s.service }));
  if (sites.some((s) => !/^[A-Z0-9 &-]{1,12}$/.test(s.code))) throw Object.assign(new Error('Site codes use letters and numbers, up to 12 characters.'), { status: 400 });
  if (new Set(sites.map((s) => s.code)).size !== sites.length) throw Object.assign(new Error('Each site code can appear only once.'), { status: 400 });
  const d = load();
  for (const old of m.sites) {
    if (sites.some((s) => s.code === old.code)) continue;
    const e = d.entries[`${period}|${old.code}`];
    if (e && [...FIELDS_NUM, ...FIELDS_TXT].some((f) => e[f] != null)) {
      throw Object.assign(new Error(`${old.code} already has figures for ${monthLabel(period)}. Clear them before removing the site.`), { status: 400 });
    }
    delete d.entries[`${period}|${old.code}`];
  }
  m.sites = sites;
  audit(user, 'sites_changed', { period, new: sites.map((s) => s.code).join(', ') });
  persist();
  return getMonth(period);
}

/** Keeps the name above each column current on open months (after a site user is renamed or moved). */
function refreshPeople(users) {
  const d = load();
  let changed = false;
  for (const m of d.months) {
    if (m.locked) continue;
    for (const s of m.sites) {
      const u = users.find((x) => x.role === 'site' && x.site === s.code);
      if (u && s.person !== u.fullName) {
        s.person = u.fullName;
        changed = true;
      }
    }
  }
  if (changed) persist();
}

/* ---------------- automatic next month ---------------- */
const localPeriod = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
/** The newest month that should exist today: next month on the last day of a month, else this month. */
function targetPeriod(now = new Date()) {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return tomorrow.getMonth() !== now.getMonth() ? localPeriod(tomorrow) : localPeriod(now);
}

function createMonth(period, createdBy, users = []) {
  const d = load();
  const prev = d.months.filter((m) => m.period < period).sort((a, b) => b.period.localeCompare(a.period))[0];
  const sites = (prev ? prev.sites : []).map((s) => {
    const u = users.find((x) => x.role === 'site' && x.site === s.code);
    return { code: s.code, person: u ? u.fullName : s.person, service: s.service };
  });
  d.months.push({ period, reportDate: monthEnd(period), locked: false, createdBy, createdAt: new Date().toISOString(), sites });
  audit(null, 'month_created', { period, new: createdBy });
  persist();
  console.log(`Module 1.3: created month ${period} (${createdBy}).`);
  return getMonth(period);
}

function ensureMonths(users = []) {
  const target = targetPeriod();
  const d = load();
  const latest = d.months.map((m) => m.period).sort().pop();
  let p = latest ? nextPeriod(latest) : target;
  while (p <= target) {
    createMonth(p, 'auto', users);
    p = nextPeriod(p);
  }
}

function createNextMonth(user, users) {
  const latest = load().months.map((m) => m.period).sort().pop();
  return createMonth(latest ? nextPeriod(latest) : localPeriod(new Date()), user.fullName || user.username, users);
}

const auditFor = (period) =>
  load()
    .audit.filter((a) => a.period === period)
    .slice(-300)
    .reverse();

module.exports = { listMonths, getMonth, saveCell, setLocked, setSites, refreshPeople, ensureMonths, createNextMonth, auditFor, targetPeriod };

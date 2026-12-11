/**
 * The portal's main database: one SQLite file, <data>/dss-portal.db, shared by every module.
 * Opened with Node's built-in node:sqlite (Node.js 22.13 or newer; no extra package).
 *
 * The same file also holds Module 3 (Control Tower) tables (users, settings, reports, jobs, ...),
 * created and changed only by its Prisma migrations. Never touch those. Every table the portal
 * itself creates has a prefix:
 *   portal_*      the portal (sign-in): portal_users, portal_migrations
 *   <module>_*    a module's own tables, e.g. ot_*, cbm_* (one prefix per module)
 *
 * The file is opened for each call and closed straight after, never kept open: Module 3 runs
 * `prisma migrate deploy` every time it starts, and that fails ("database is locked") while any
 * other connection to the file is open.
 *
 *   const db = require('./db');
 *   db.get('SELECT * FROM portal_users WHERE username = ?', name);
 *   db.tx((d) => { d.prepare(...).run(...); d.prepare(...).run(...); });   // one connection, all or nothing
 */
const fs = require('fs');
const { DATA_DIR, dataPath } = require('./paths');

const DB_FILE = dataPath('dss-portal.db');

let DatabaseSync = null;
let prepared = false;

function connect() {
  if (!DatabaseSync) {
    try {
      ({ DatabaseSync } = require('node:sqlite'));
    } catch {
      throw new Error(`The portal's main database needs Node.js 22.13 or newer (this one runs ${process.version}). Update Node.js and restart the portal.`);
    }
  }
  if (!prepared) fs.mkdirSync(DATA_DIR, { recursive: true });
  const d = new DatabaseSync(DB_FILE);
  // busy_timeout: wait (rather than fail) while Module 3's API or worker is writing.
  d.exec('PRAGMA busy_timeout = 30000; PRAGMA foreign_keys = ON;');
  if (!prepared) {
    // WAL (kept in the file): Module 3's API and worker read and write it at the same time.
    d.exec('PRAGMA journal_mode = WAL;');
    d.exec('CREATE TABLE IF NOT EXISTS portal_migrations (name TEXT PRIMARY KEY, done_at TEXT NOT NULL, note TEXT);');
    prepared = true;
  }
  return d;
}

/** Opens the database, runs fn(connection), closes it again. */
function use(fn) {
  const d = connect();
  try {
    return fn(d);
  } finally {
    d.close();
  }
}

const plain = (o) => (o ? { ...o } : o); // node:sqlite rows have a null prototype
const all = (sql, ...p) => use((d) => d.prepare(sql).all(...p).map(plain));
const get = (sql, ...p) => use((d) => plain(d.prepare(sql).get(...p)));
const run = (sql, ...p) => use((d) => d.prepare(sql).run(...p));
const exec = (sql) => use((d) => d.exec(sql));

/** Runs fn(connection) inside one transaction (all or nothing). */
function tx(fn) {
  return use((d) => {
    d.exec('BEGIN IMMEDIATE');
    try {
      const out = fn(d);
      d.exec('COMMIT');
      return out;
    } catch (e) {
      d.exec('ROLLBACK');
      throw e;
    }
  });
}

/**
 * Runs a one-time step (e.g. importing an old JSON file) once per database, recorded in portal_migrations.
 * fn(connection) runs in the same transaction and may return a short note; if it throws, nothing is
 * recorded and it runs again at the next start. Returns true when it ran now.
 */
function once(name, fn) {
  const done = (d) => d.prepare('SELECT 1 AS done FROM portal_migrations WHERE name = ?').get(name);
  if (get('SELECT 1 AS done FROM portal_migrations WHERE name = ?', name)) return false;
  return tx((d) => {
    if (done(d)) return false;
    const note = fn(d);
    d.prepare('INSERT INTO portal_migrations (name, done_at, note) VALUES (?, ?, ?)').run(name, new Date().toISOString(), note == null ? null : String(note));
    return true;
  });
}

module.exports = { DB_FILE, use, all, get, run, exec, tx, once };

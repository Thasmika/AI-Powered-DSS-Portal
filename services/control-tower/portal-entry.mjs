/**
 * Runs the Control Tower as Module 3 of the EFL DSS Portal.
 *
 *   node portal-entry.mjs all      database changes + starting data, then the API and the worker
 *   node portal-entry.mjs admin --email you@efl.global --name "Your Name"   first administrator (optional)
 *
 * Started by the portal (backend/src/m3/service.js) on a normal install, or as the command of
 * its own Docker container. Settings come from the portal's backend/.env: every M3_<NAME> line
 * becomes <NAME> here (M3_DATABASE_URL -> DATABASE_URL), so the two programs never mix settings.
 * Exit code 78 = a required setting is missing (the portal then shows a message, no restart loop).
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const EXIT_NOT_CONFIGURED = 78;
const log = (line) => console.log(`[control-tower] ${line}`);

/* ---------- settings ---------- */
const env = { ...process.env };
// Portal settings with the same names but other meanings must not leak into the Control Tower.
for (const name of ['TRUST_PROXY', 'PORT', 'DATABASE_URL', 'SHADOW_DATABASE_URL']) delete env[name];
for (const [name, value] of Object.entries(process.env)) {
  if (name.startsWith('M3_') && name.length > 3) env[name.slice(3)] = value;
}
const defaults = {
  APP_ENV: 'development',
  API_PORT: '5110',
  // The portal on the same computer passes every request on (Docker: M3_TRUST_PROXY=1).
  TRUST_PROXY: 'loopback',
  COOKIE_SECURE: 'false',
  API_DOCS_ENABLED: 'false',
  VIRUS_SCANNER: 'none',
  MAIL_ENABLED: 'false',
  WEB_BASE_PATH: '/m3',
  WEB_DIST_DIR: join(root, 'apps', 'web', 'dist'),
};
for (const [name, value] of Object.entries(defaults)) if (!env[name]) env[name] = value;
// The portal's data folder (portal: backend/data, Docker: /data). Unless set otherwise:
//   <data>/dss-portal.db      the portal's main database (SQLite), shared by every module
//   <data>/m3/file-store      Module 3's uploaded SOP files
if (env.PORTAL_DATA_DIR) {
  const data = env.PORTAL_DATA_DIR.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!env.DATABASE_URL) env.DATABASE_URL = `file:${data}/dss-portal.db`;
  if (!env.FILE_STORE_ROOT) env.FILE_STORE_ROOT = `${data}/m3/file-store`;
}
// Links in e-mails: the address people open (PUBLIC_URL, e.g. https://dssportal.efl3plofc.com) + /m3.
if (!env.WEB_BASE_URL && process.env.PUBLIC_URL) env.WEB_BASE_URL = `${process.env.PUBLIC_URL.replace(/\/+$/, '')}/m3`;

const missing = ['DATABASE_URL', 'WEB_BASE_URL'].filter((n) => !env[n]);
if (missing.length) {
  log(`Missing in backend/.env: ${missing.map((n) => `M3_${n}`).join(', ')}. See backend/.env.example.`);
  process.exit(EXIT_NOT_CONFIGURED);
}

/* ---------- helpers ---------- */
const prismaCli = join(root, 'packages', 'db', 'node_modules', 'prisma', 'build', 'index.js');

function runOnce(label, args, cwd) {
  log(label);
  const r = spawnSync(process.execPath, args, { cwd, env, stdio: 'inherit' });
  if (r.status !== 0) {
    log(`${label} failed (code ${r.status}). Check M3_DATABASE_URL and that MySQL is running.`);
    process.exit(r.status === null ? 1 : r.status === EXIT_NOT_CONFIGURED ? 1 : r.status);
  }
}

const children = new Set();
let stopping = false;

function keepRunning(name, script, cwd) {
  const child = spawn(process.execPath, ['--enable-source-maps', script], { cwd, env, stdio: 'inherit' });
  children.add(child);
  child.on('exit', (code) => {
    children.delete(child);
    if (stopping) return;
    log(`${name} stopped (code ${code}); starting it again in 5 seconds.`);
    setTimeout(() => !stopping && keepRunning(name, script, cwd), 5000);
  });
}

function stopAll() {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => process.exit(0), 3000).unref();
}

/* ---------- commands ---------- */
const command = process.argv[2] || 'all';

/** SQLite (file:...): make the folder, and let the API and the worker read while the other writes. */
function prepareSqlite() {
  if (!env.DATABASE_URL.startsWith('file:')) return;
  const file = env.DATABASE_URL.replace(/^file:(\/\/)?/, '');
  mkdirSync(dirname(file), { recursive: true });
  const fromDb = createRequire(join(root, 'packages', 'db', 'package.json'));
  const Database = createRequire(fromDb.resolve('@prisma/adapter-better-sqlite3'))('better-sqlite3');
  const db = new Database(file);
  db.pragma('journal_mode = WAL'); // kept in the file: set once, used by every connection
  db.close();
  log(`Database: SQLite file ${file}`);
}

if (command === 'all') {
  prepareSqlite();
  runOnce('Applying database changes (prisma migrate deploy)', [prismaCli, 'migrate', 'deploy'], join(root, 'packages', 'db'));
  runOnce('Loading starting data (roles, teams, settings)', ['dist/seed.js'], join(root, 'packages', 'db'));
  keepRunning('API', 'dist/main.js', join(root, 'apps', 'api'));
  keepRunning('Worker', 'dist/main.js', join(root, 'apps', 'worker'));

  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, stopAll);
  // Started by the portal: stop together with it, even if it was closed without a goodbye.
  const parent = process.ppid;
  if (process.env.M3_SERVICE_URL === undefined && parent > 1) {
    setInterval(() => {
      try {
        process.kill(parent, 0);
      } catch {
        log('The DSS Portal has stopped; stopping the Control Tower too.');
        stopAll();
      }
    }, 3000).unref();
  }
} else if (command === 'admin') {
  runOnce('Creating the first administrator', ['dist/scripts/setup-admin.js', ...process.argv.slice(3)], join(root, 'apps', 'worker'));
} else {
  console.error('Usage: node portal-entry.mjs all | admin --email <e-mail> --name "<name>"');
  process.exit(1);
}

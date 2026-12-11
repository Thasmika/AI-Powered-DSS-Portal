/**
 * Installs and builds the Control Tower as Module 3 of the EFL DSS Portal.
 * Run by the portal's own scripts (portal folder):
 *   npm run install:all  ->  node services/control-tower/portal-build.mjs install
 *   npm run build        ->  node services/control-tower/portal-build.mjs build
 * Uses pnpm (the version in package.json), fetched by npx: nothing extra to install by hand.
 */
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const PNPM = 'npx -y pnpm@12.16.1';
const step = process.argv[2];

/** A setting from the portal's backend/.env (or the environment, e.g. in Docker). */
function portalSetting(name) {
  if (process.env[name]) return process.env[name];
  const file = join(root, '..', '..', 'backend', '.env');
  if (!existsSync(file)) return '';
  const line = readFileSync(file, 'utf8').split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1).trim().replace(/^["']|["']$/g, '') : '';
}

function run(command, env = {}) {
  console.log(`\n[m3] ${command}`);
  execSync(command, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
}

if (step === 'install') {
  run(`${PNPM} install --frozen-lockfile`);
} else if (step === 'build') {
  // The database kind is fixed when the code is built: SQLite (default, one file in the portal's data
  // folder) or MySQL when backend/.env has M3_DATABASE_URL=mysql://... No database is opened here.
  const mysql = /^mysql:\/\//.test(portalSetting('M3_DATABASE_URL'));
  console.log(`[m3] Building Module 3 for ${mysql ? 'MySQL' : 'SQLite'}`);
  const noDb = { DATABASE_URL: mysql ? 'mysql://build:build@127.0.0.1:3306/build' : 'file:./build.db' };
  run(`${PNPM} build:packages`, noDb);
  // tsc directly, not "nest build": the Nest CLI itself needs Node 24, the built API runs on Node 22.13+.
  // A full build each time (--incremental false): a leftover build cache would skip writing dist.
  rmSync(join(root, 'apps', 'api', 'dist'), { recursive: true, force: true });
  run(`${PNPM} --filter @dss/api exec tsc -p tsconfig.build.json --incremental false`);
  run(`${PNPM} --filter @dss/worker build`);
  // The web app is served by the portal at /m3/.
  run(`${PNPM} --filter @dss/web build`, { CT_BASE_PATH: '/m3/' });
} else {
  console.error('Usage: node portal-build.mjs install | build');
  process.exit(1);
}

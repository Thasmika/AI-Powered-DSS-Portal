/**
 * One-time set-up of the Module 3 (Control Tower) database on this computer's MySQL 8 or MariaDB 10.11+.
 * In the portal folder:   npm run m3:setup-db
 *
 * Asks for the MySQL root password (typed by you, not stored), then creates
 *   - the database  dss_control_tower
 *   - the user      dss_app@localhost, with a new random password, rights on that database only
 * and writes M3_DATABASE_URL to backend/.env. Running it again gives dss_app a new password.
 * Docker does not need this: its MySQL container is set up from M3_MYSQL_* in backend/.env.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const ENV_FILE = join(root, '..', '..', 'backend', '.env');
const DATABASE = 'dss_control_tower';
const USER = 'dss_app';

// The MySQL driver that the Control Tower already uses (installed by npm run install:all).
const fromDb = createRequire(join(root, 'packages', 'db', 'package.json'));
const mariadb = createRequire(fromDb.resolve('@prisma/adapter-mariadb'))('mariadb');

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => {
        if (s.includes(question)) rl.output.write(s);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer);
    });
  });
}

function setEnvLine(name, value) {
  let text = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, 'utf8') : '';
  const line = `${name}="${value}"`;
  const pattern = new RegExp(`^${name}=.*$`, 'm');
  text = pattern.test(text) ? text.replace(pattern, line) : `${text.replace(/\s*$/, '')}\n${line}\n`;
  writeFileSync(ENV_FILE, text.startsWith('\n') ? text.slice(1) : text);
}

const host = (await ask('MySQL address [127.0.0.1]: ')).trim() || '127.0.0.1';
const port = Number((await ask('MySQL port [3306]: ')).trim() || 3306);
const rootUser = (await ask('MySQL admin user [root]: ')).trim() || 'root';
const rootPassword = await ask(`Password of ${rootUser}: `, true);

let conn;
try {
  conn = await mariadb.createConnection({ host, port, user: rootUser, password: rootPassword, allowPublicKeyRetrieval: true });
} catch (error) {
  console.error(`\nCould not sign in to MySQL as ${rootUser}: ${error.message}`);
  process.exit(1);
}

const password = randomBytes(18).toString('hex');
try {
  // MySQL 8 or MariaDB (the web server runs MariaDB 10.11): same collation as the Control Tower's tables.
  const [{ version }] = await conn.query('SELECT VERSION() AS version');
  const mariadb = /mariadb/i.test(version);
  // MySQL 8: its standard sign-in method, which the database tools support. MariaDB: its own default.
  const identified = mariadb ? 'IDENTIFIED BY ?' : 'IDENTIFIED WITH caching_sha2_password BY ?';
  console.log(`Connected to ${mariadb ? 'MariaDB' : 'MySQL'} ${version}`);
  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${DATABASE}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.query(`CREATE USER IF NOT EXISTS '${USER}'@'localhost' ${identified}`, [password]);
  await conn.query(`ALTER USER '${USER}'@'localhost' ${identified}`, [password]);
  await conn.query(`GRANT ALL PRIVILEGES ON \`${DATABASE}\`.* TO '${USER}'@'localhost'`);
  await conn.query('FLUSH PRIVILEGES');
} catch (error) {
  console.error(`\nMySQL refused the set-up: ${error.message}`);
  process.exit(1);
} finally {
  await conn.end();
}

setEnvLine('M3_DATABASE_URL', `mysql://${USER}:${password}@${host}:${port}/${DATABASE}`);
console.log(`\nDone: database ${DATABASE} and user ${USER} are ready, and M3_DATABASE_URL is in backend/.env.`);
console.log('Restart the portal (npm start). Module 3 creates its tables by itself on the first start.');

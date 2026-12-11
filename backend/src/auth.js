const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const db = require('./db');
const { dataPath } = require('./paths');
// The old user store. Imported ONCE into the main database (table portal_users), then only kept as a backup:
// the portal no longer reads or writes it.
const OLD_USERS_FILE = dataPath('users.json');
const TOKEN_TTL = process.env.TOKEN_TTL || '12h';
const MIN_PASSWORD = 8;
// site = a site person for Module 1.3 (OT Recovery): fills only their own site's column and
// can open nothing else in the portal (see SITE_ALLOWED below).
const ROLES = ['admin', 'manager', 'site'];
const SITE_CODE = /^[A-Z0-9 &-]{1,12}$/;

/* ---------------- JWT secret ---------------- */
const PLACEHOLDER_SECRET = 'replace-with-a-long-random-string';
let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET is not set in backend/.env. Set it to a long random string (e.g. 64 hex characters) and restart.');
  }
  jwtSecret = crypto.randomBytes(32).toString('hex');
  console.warn('JWT_SECRET not set in backend/.env; using a temporary secret (logins reset on restart).');
} else if (jwtSecret === PLACEHOLDER_SECRET || jwtSecret.length < 32) {
  const msg = 'JWT_SECRET in backend/.env is the example value or shorter than 32 characters. Anyone who guesses it can log in as any user.';
  if (process.env.NODE_ENV === 'production') throw new Error(msg);
  console.warn(msg);
}

/* ---------------- users: table portal_users in the main database (dss-portal.db) ---------------- */
let usersReady = false;

/** Creates portal_users and, the first time only, copies every account from the old users.json into it. */
function usersTable() {
  if (usersReady) return;
  db.exec(`CREATE TABLE IF NOT EXISTS portal_users (
    username            TEXT PRIMARY KEY,
    full_name           TEXT NOT NULL,
    role                TEXT NOT NULL,
    site                TEXT,
    password_hash       TEXT NOT NULL,
    created_at          TEXT NOT NULL,
    password_changed_at TEXT
  );`);
  db.once('portal-users-from-users-json', importOldUsers);
  usersReady = true;
}

function importOldUsers(d) {
  let list;
  try {
    list = JSON.parse(fs.readFileSync(OLD_USERS_FILE, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return 'no users.json: nothing to import';
    throw new Error(`Could not read ${OLD_USERS_FILE} to copy its users into the main database (${e.message}). Fix or remove that file and restart.`);
  }
  if (!Array.isArray(list)) throw new Error(`${OLD_USERS_FILE} is not a list of users. Fix or remove that file and restart.`);
  const insert = d.prepare(`INSERT OR IGNORE INTO portal_users
    (username, full_name, role, site, password_hash, created_at, password_changed_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  let added = 0;
  const skipped = [];
  for (const u of list) {
    const username = String(u?.username || '').trim().toLowerCase();
    if (!username || !ROLES.includes(u.role) || typeof u.passwordHash !== 'string' || !u.passwordHash) {
      skipped.push(username || '(no username)');
      continue;
    }
    const r = insert.run(
      username,
      String(u.fullName || username).slice(0, 120),
      u.role,
      u.role === 'site' && u.site ? String(u.site) : null,
      u.passwordHash,
      u.createdAt || new Date().toISOString(),
      u.passwordChangedAt || null,
    );
    added += Number(r.changes);
  }
  const note = `imported ${added} of ${list.length} users from users.json${skipped.length ? `; skipped (not valid): ${skipped.join(', ')}` : ''}`;
  console.log(`Main database: ${note}. users.json is kept only as a backup and is no longer used.`);
  return note;
}

/** A row of portal_users in the shape users.json had (so every caller keeps working). */
const toUser = (r) =>
  r && {
    username: r.username,
    fullName: r.full_name,
    role: r.role,
    ...(r.site ? { site: r.site } : {}),
    passwordHash: r.password_hash,
    createdAt: r.created_at,
    ...(r.password_changed_at ? { passwordChangedAt: r.password_changed_at } : {}),
  };

/** Every user (read from the database each time, so a change applies at once). */
function loadUsers() {
  usersTable();
  return db.all('SELECT * FROM portal_users ORDER BY created_at, username').map(toUser);
}

/** One user by username, or null. */
function getUser(username) {
  usersTable();
  return toUser(db.get('SELECT * FROM portal_users WHERE username = ?', String(username || '').toLowerCase())) || null;
}

function checkSite(role, site) {
  if (role !== 'site') return undefined;
  const code = String(site || '').trim().toUpperCase();
  if (!SITE_CODE.test(code)) throw new Error('Choose the site (column) this person fills in, e.g. OFC.');
  return code;
}

function addUser({ username, password, fullName = '', role = 'manager', site }) {
  const uname = String(username || '').trim().toLowerCase();
  if (!uname || !password) throw new Error('Username and password are required.');
  if (!/^[a-z0-9._@-]{2,64}$/.test(uname)) throw new Error('Username may only use letters, numbers and . _ @ - (2 to 64 characters).');
  if (String(password).length < MIN_PASSWORD) throw new Error(`Password must be at least ${MIN_PASSWORD} characters.`);
  if (!ROLES.includes(role)) throw new Error(`Role must be one of: ${ROLES.join(', ')}.`);
  if (getUser(uname)) throw new Error(`User "${uname}" already exists.`);
  const code = checkSite(role, site);
  const r = db.run(
    `INSERT OR IGNORE INTO portal_users (username, full_name, role, site, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    uname,
    String(fullName || uname).slice(0, 120),
    role,
    code || null,
    bcrypt.hashSync(String(password), 10),
    new Date().toISOString(),
  );
  if (!Number(r.changes)) throw new Error(`User "${uname}" already exists.`);
}

/** Changes a site user's name or site (Module 1.3 admin page). Other roles are managed with npm run add-user. */
function updateSiteUser(username, { fullName, site }) {
  const u = getUser(username);
  if (!u || u.role !== 'site') throw new Error('That site user does not exist.');
  if (fullName !== undefined) {
    const name = String(fullName).trim().slice(0, 120);
    if (!name) throw new Error('Enter the person\'s name.');
    u.fullName = name;
  }
  if (site !== undefined) u.site = checkSite('site', site);
  db.run('UPDATE portal_users SET full_name = ?, site = ? WHERE username = ?', u.fullName, u.site || null, u.username);
  return u;
}

function setPassword(username, password) {
  if (String(password || '').length < MIN_PASSWORD) throw new Error(`Password must be at least ${MIN_PASSWORD} characters.`);
  const u = getUser(username);
  if (!u) throw new Error('That user does not exist.');
  db.run(
    'UPDATE portal_users SET password_hash = ?, password_changed_at = ? WHERE username = ?',
    bcrypt.hashSync(String(password), 10),
    new Date().toISOString(),
    u.username,
  );
}

function removeSiteUser(username) {
  const u = getUser(username);
  if (!u || u.role !== 'site') throw new Error('That site user does not exist.');
  db.run("DELETE FROM portal_users WHERE username = ? AND role = 'site'", u.username);
}

/**
 * What a site user may call: Module 1.3 only, their own profile, and the AI Assistant
 * in the Module 1.3 context. Everything else in the portal answers 403 for them.
 */
function siteAllowed(req) {
  const url = req.originalUrl.split('?')[0];
  if (url.startsWith('/api/ot/') || url === '/api/ot' || url === '/api/auth/me' || url === '/api/auth/password' || url === '/api/auth/logout' || url === '/api/chat/status') return true;
  if (url === '/api/chat') return req.body?.module === 'ot';
  return false;
}

/** Create the first admin from ADMIN_USERNAME / ADMIN_PASSWORD in .env if no users exist yet. */
function ensureAdmin() {
  if (loadUsers().length) return;
  const { ADMIN_USERNAME, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_USERNAME || !ADMIN_PASSWORD) {
    console.warn('No users exist. Set ADMIN_USERNAME and ADMIN_PASSWORD in backend/.env, or run "npm run add-user".');
    return;
  }
  if (ADMIN_PASSWORD === 'change-me') {
    console.warn('ADMIN_PASSWORD in backend/.env is still the example value "change-me"; the admin user was NOT created. Choose a strong password and restart.');
    return;
  }
  addUser({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD, fullName: 'Administrator', role: 'admin' });
  console.log(`Created initial admin user "${ADMIN_USERNAME.toLowerCase()}".`);
}

/* ---------------- brute-force protection ---------------- */
// 5 failed attempts per username+IP -> 10 minute lock, and at most 30 failed attempts per IP
// (any usernames) in 15 minutes, so one address cannot try passwords against every user.
const attempts = new Map(); // `${username}|${ip}` -> { count, lockedUntil, last }
const ipFailures = new Map(); // ip -> { count, resetAt }
const MAX_ATTEMPTS = 5;
const LOCK_MS = 10 * 60 * 1000;
const IP_MAX = 30;
const IP_WINDOW_MS = 15 * 60 * 1000;

setInterval(() => {
  const now = Date.now();
  for (const [k, a] of attempts) if (a.lockedUntil <= now && now - a.last > LOCK_MS) attempts.delete(k);
  for (const [k, v] of ipFailures) if (v.resetAt <= now) ipFailures.delete(k);
}, 60_000).unref();

// Compared against when the username does not exist, so a wrong username takes as long as a wrong password
// (otherwise the response time tells an attacker which usernames are real).
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);

const tooMany = (res, until) =>
  res
    .status(429)
    .set('Retry-After', String(Math.ceil((until - Date.now()) / 1000)))
    .json({ error: `Too many failed attempts. Try again in ${Math.ceil((until - Date.now()) / 60000)} minute(s).` });

async function login(req, res) {
  const username = String(req.body?.username || '').trim().toLowerCase().slice(0, 64);
  const password = String(req.body?.password || '').slice(0, 200);
  if (!username || !password) return res.status(400).json({ error: 'Enter your username and password.' });

  const now = Date.now();
  const ipf = ipFailures.get(req.ip);
  if (ipf && ipf.resetAt > now && ipf.count >= IP_MAX) return tooMany(res, ipf.resetAt);

  const key = `${username}|${req.ip}`;
  const a = attempts.get(key);
  if (a && a.lockedUntil > now) return tooMany(res, a.lockedUntil);

  const user = getUser(username);
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) {
    const next = { count: (a?.count || 0) + 1, lockedUntil: 0, last: now };
    if (next.count >= MAX_ATTEMPTS) next.lockedUntil = now + LOCK_MS;
    attempts.set(key, next);
    const f = ipf && ipf.resetAt > now ? ipf : { count: 0, resetAt: now + IP_WINDOW_MS };
    f.count += 1;
    ipFailures.set(req.ip, f);
    console.warn(`Failed login for "${username}" from ${req.ip}`);
    return res.status(401).json({ error: 'Invalid username or password.' });
  }

  attempts.delete(key);
  const profile = { username: user.username, fullName: user.fullName, role: user.role, ...(user.site ? { site: user.site } : {}) };
  const token = jwt.sign({ sub: user.username }, jwtSecret, { expiresIn: TOKEN_TTL, algorithm: 'HS256' });
  res.json({ token, user: profile });
}

/* ---------------- sign-out ---------------- */
// Tokens of people who signed out stop working at once (kept until they would have expired anyway).
// In memory: a restart forgets them, so tokens are also short-lived (TOKEN_TTL).
const revoked = new Map(); // sha256(token) -> exp (ms)
const tokenKey = (t) => crypto.createHash('sha256').update(t).digest('hex');
setInterval(() => {
  const now = Date.now();
  for (const [k, exp] of revoked) if (exp <= now) revoked.delete(k);
}, 10 * 60_000).unref();

/** POST /api/auth/logout: ends this session's token on the server. */
function logout(req, res) {
  const token = (req.headers.authorization || '').slice(7);
  const exp = (req.tokenExp || 0) * 1000;
  if (token && exp > Date.now() && revoked.size < 100000) revoked.set(tokenKey(token), exp);
  res.json({ ok: true });
}

/**
 * Checks the Bearer token, then reads the user from the database (portal_users) on every request:
 * a removed user is logged out at once, and a changed role takes effect at once
 * (the role is never trusted from the token).
 */
function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Please log in.' });
  let payload;
  try {
    payload = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
  } catch {
    return res.status(401).json({ error: 'Your session has expired. Please log in again.' });
  }
  if (revoked.size && revoked.has(tokenKey(token))) return res.status(401).json({ error: 'You have signed out. Please log in again.' });
  req.tokenExp = payload.exp;
  const username = payload.sub || payload.username; // `username` = tokens issued before this change
  const user = getUser(username);
  if (!user) return res.status(401).json({ error: 'Your account is no longer active. Please log in again.' });
  // A password change (by the user or an admin) ends every session signed in before it.
  if (user.passwordChangedAt && !(payload.iat >= Math.floor(Date.parse(user.passwordChangedAt) / 1000))) {
    return res.status(401).json({ error: 'Your password was changed. Please sign in again with the new password.' });
  }
  req.user = { username: user.username, fullName: user.fullName, role: user.role, ...(user.site ? { site: user.site } : {}) };
  if (user.role === 'site' && !siteAllowed(req)) {
    return res.status(403).json({ error: 'Your account can only use Module 1.3 (OT Recovery, Claim & Demurrage).' });
  }
  next();
}

/** Rules for a password a person chooses themselves (admin-set passwords only need 8+ characters). */
function passwordProblem(pw, username) {
  const p = String(pw || '');
  if (p.length < 10) return 'Use at least 10 characters.';
  if (p.length > 200) return 'Use at most 200 characters.';
  if (!/[a-z]/i.test(p) || !/\d/.test(p)) return 'Use both letters and numbers.';
  const name = String(username || '').toLowerCase().split('@')[0];
  if (name.length >= 3 && p.toLowerCase().includes(name)) return 'Do not use your username in the password.';
  return null;
}

/**
 * POST /api/auth/password { current, next }: the signed-in person changes their own password.
 * Other sessions of that person end (passwordChangedAt); this one gets a fresh token.
 */
async function changePassword(req, res) {
  const current = String(req.body?.current || '').slice(0, 200);
  const next = String(req.body?.next || '');
  const user = getUser(req.user.username);
  if (!user) return res.status(401).json({ error: 'Please log in again.' });
  if (!(await bcrypt.compare(current, user.passwordHash))) return res.status(400).json({ error: 'Your current password is not correct.' });
  const problem = passwordProblem(next, user.username);
  if (problem) return res.status(400).json({ error: problem });
  if (await bcrypt.compare(next, user.passwordHash)) return res.status(400).json({ error: 'Choose a password different from the current one.' });
  setPassword(user.username, next);
  console.log(`Password changed by "${user.username}".`);
  const token = jwt.sign({ sub: user.username }, jwtSecret, { expiresIn: TOKEN_TTL, algorithm: 'HS256' });
  res.json({ token, user: req.user });
}

module.exports = { login, logout, requireAuth, ensureAdmin, addUser, loadUsers, getUser, updateSiteUser, setPassword, removeSiteUser, changePassword, passwordProblem, ROLES };

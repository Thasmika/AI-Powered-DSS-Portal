/**
 * Module 1.3 - OT Recovery, Claim & Demurrage API (mounted at /api/ot, behind login).
 *
 * Who can do what:
 *   site     (a site person)  sees every column, fills in only the white cells of their own site's column
 *   manager                   sees and downloads the report, edits nothing
 *   admin                     fills in every column, locks months, changes sites, manages site users
 *
 *   GET    /months                     months, newest first
 *   GET    /months/:period             one month: sites, entries
 *   PUT    /months/:period/entries/:site   { field, value }  save one white cell
 *   POST   /months/:period/lock        { locked }            (admin)
 *   POST   /months                     create the next month now (admin; normally automatic)
 *   PUT    /months/:period/sites       { sites: [{ code, person, service }] }  (admin)
 *   GET    /months/:period/audit       change history (admin)
 *   GET    /users                      site users (admin)
 *   POST   /users                      { username, password, fullName, site }  (admin)
 *   PUT    /users/:username            { fullName, site }  (admin)
 *   POST   /users/:username/password   { password }  (admin)
 *   DELETE /users/:username            (admin)
 */
const express = require('express');
const store = require('./store');
const auth = require('../auth');

const router = express.Router();
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const isAdmin = (req) => req.user?.role === 'admin';
const adminOnly = (req, res, next) => (isAdmin(req) ? next() : res.status(403).json({ error: 'Only an admin can do this.' }));
const fail = (res, e) => res.status(e.status || 400).json({ error: e.message || 'Bad request.' });
const siteUsers = () => auth.loadUsers().filter((u) => u.role === 'site');

// Create missing months now and every 30 minutes (the next month appears on the last day of each month).
const tick = () => {
  try {
    store.ensureMonths(siteUsers());
  } catch (e) {
    console.error('Module 1.3: could not create the next month:', e);
  }
};
tick();
setInterval(tick, 30 * 60 * 1000).unref();

router.get('/months', (req, res) => res.json(store.listMonths()));

router.get('/months/:period', (req, res) => {
  const m = PERIOD.test(req.params.period) && store.getMonth(req.params.period);
  if (!m) return res.status(404).json({ error: 'That month does not exist.' });
  res.json(m);
});

router.put('/months/:period/entries/:site', (req, res) => {
  const { period, site } = req.params;
  if (!PERIOD.test(period)) return res.status(404).json({ error: 'That month does not exist.' });
  if (req.user.role === 'manager') return res.status(403).json({ error: 'Managers can view this report but not change it.' });
  if (req.user.role === 'site' && req.user.site !== site) {
    return res.status(403).json({ error: `You can only fill in the ${req.user.site} column.` });
  }
  if (!isAdmin(req) && req.user.role !== 'site') return res.status(403).json({ error: 'You cannot change this report.' });
  try {
    const { field, value } = req.body || {};
    res.json({ entry: store.saveCell(period, site, String(field || ''), value, req.user) });
  } catch (e) {
    fail(res, e);
  }
});

router.post('/months/:period/lock', adminOnly, (req, res) => {
  const m = store.setLocked(req.params.period, !!req.body?.locked, req.user);
  if (!m) return res.status(404).json({ error: 'That month does not exist.' });
  res.json(m);
});

router.post('/months', adminOnly, (req, res) => res.json(store.createNextMonth(req.user, siteUsers())));

router.put('/months/:period/sites', adminOnly, (req, res) => {
  try {
    res.json(store.setSites(req.params.period, req.body?.sites, req.user));
  } catch (e) {
    fail(res, e);
  }
});

router.get('/months/:period/audit', adminOnly, (req, res) => res.json(store.auditFor(req.params.period)));

/* ---------------- site users ---------------- */
const userJson = (u) => ({ username: u.username, fullName: u.fullName, site: u.site || '', createdAt: u.createdAt, passwordChangedAt: u.passwordChangedAt || null });

router.get('/users', adminOnly, (req, res) => res.json(siteUsers().map(userJson)));

router.post('/users', adminOnly, (req, res) => {
  const { username, password, fullName, site } = req.body || {};
  try {
    auth.addUser({ username, password, fullName, role: 'site', site });
    store.refreshPeople(auth.loadUsers());
    res.json(userJson(auth.loadUsers().find((u) => u.username === String(username).trim().toLowerCase())));
  } catch (e) {
    fail(res, e);
  }
});

router.put('/users/:username', adminOnly, (req, res) => {
  try {
    const u = auth.updateSiteUser(req.params.username, { fullName: req.body?.fullName, site: req.body?.site });
    store.refreshPeople(auth.loadUsers());
    res.json(userJson(u));
  } catch (e) {
    fail(res, e);
  }
});

router.post('/users/:username/password', adminOnly, (req, res) => {
  const u = siteUsers().find((x) => x.username === String(req.params.username).toLowerCase());
  if (!u) return res.status(404).json({ error: 'That site user does not exist.' });
  try {
    auth.setPassword(u.username, req.body?.password);
    res.json({ ok: true });
  } catch (e) {
    fail(res, e);
  }
});

router.delete('/users/:username', adminOnly, (req, res) => {
  try {
    auth.removeSiteUser(req.params.username);
    res.json({ ok: true });
  } catch (e) {
    fail(res, e);
  }
});

module.exports = router;

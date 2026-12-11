/**
 * Share links for report files (PDF / Excel / PNG picture).
 * A shared file is saved in backend/data/shares/<token>.<ext> and listed in data/shares.json.
 * Anyone with the link can download it until it expires (default 7 days); no login needed.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { DATA_DIR: DATA } = require('./paths');
const DIR = path.join(DATA, 'shares');
const INDEX = path.join(DATA, 'shares.json');
const DAY = 86400000;

const TYPES = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  png: 'image/png', // Module 1.2 forecast Summary Report picture
};

function load() {
  try {
    return JSON.parse(fs.readFileSync(INDEX, 'utf8'));
  } catch {
    return [];
  }
}
function save(list) {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = `${INDEX}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 1));
  fs.renameSync(tmp, INDEX);
}
const fileOf = (s) => path.join(DIR, `${s.token}.${s.format}`);

/** Removes expired shares (and their files). Returns the ones still valid. */
function prune() {
  const now = Date.now();
  const list = load();
  const keep = list.filter((s) => new Date(s.expiresAt).getTime() > now);
  if (keep.length !== list.length) {
    for (const s of list) if (!keep.includes(s)) fs.rmSync(fileOf(s), { force: true });
    save(keep);
  }
  return keep;
}

function createShare({ reportId, format, fileName, buffer, createdBy, days = 7 }) {
  if (!TYPES[format]) throw new Error('Unknown file format.');
  const list = prune();
  const share = {
    token: crypto.randomBytes(18).toString('base64url'),
    reportId,
    format,
    fileName,
    size: buffer.length,
    createdBy,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + days * DAY).toISOString(),
    downloads: 0,
  };
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(fileOf(share), buffer);
  list.push(share);
  save(list);
  return share;
}

/** Returns { share, file, type } for a valid token, or null. Counts the download. */
function openShare(token) {
  const list = prune();
  const share = list.find((s) => s.token === token);
  if (!share || !fs.existsSync(fileOf(share))) return null;
  share.downloads += 1;
  save(list);
  return { share, file: fileOf(share), type: TYPES[share.format] };
}

const listShares = (reportId) => prune().filter((s) => s.reportId === reportId);

function revokeShare(token) {
  const list = load();
  const share = list.find((s) => s.token === token);
  if (!share) return false;
  fs.rmSync(fileOf(share), { force: true });
  save(list.filter((s) => s !== share));
  return true;
}

/** Shares of a removed report are removed too. */
function removeReportShares(reportId) {
  for (const s of load().filter((x) => x.reportId === reportId)) revokeShare(s.token);
}

module.exports = { createShare, openShare, listShares, revokeShare, removeReportShares, TYPES };

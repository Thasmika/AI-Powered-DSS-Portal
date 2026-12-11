/**
 * Saved SOPs for Module 2, in backend/data/sops.json (private, not committed).
 * Each record keeps the user's form input and the full SOP (so it can be edited and downloaded again).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { dataPath } = require('../paths');
const FILE = dataPath('sops.json');

function load() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return [];
  }
}
function save(list) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(list, null, 1));
  fs.renameSync(`${FILE}.tmp`, FILE);
}

const summary = (r) => ({
  id: r.id,
  client: r.sop.meta.client,
  clientCode: r.sop.meta.clientCode,
  docId: r.sop.meta.docId,
  vertical: r.sop.meta.vertical,
  templateKey: r.sop.templateKey,
  site: r.sop.meta.site,
  version: r.sop.meta.version,
  gaps: (r.sop.gaps || []).length,
  aiUsed: !!r.sop.ai?.used,
  createdBy: r.createdBy,
  createdByUser: r.createdByUser,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const listSops = () =>
  load()
    .map(summary)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

const getSop = (id) => load().find((r) => r.id === id) || null;

function createSop({ form, sop, warnings, createdBy, createdByUser }) {
  const now = new Date().toISOString();
  const rec = { id: crypto.randomUUID(), form, sop, warnings: warnings || [], createdBy, createdByUser, createdAt: now, updatedAt: now };
  const list = load();
  list.push(rec);
  save(list);
  return rec;
}

function updateSop(id, sop, by) {
  const list = load();
  const rec = list.find((r) => r.id === id);
  if (!rec) return null;
  rec.sop = sop;
  rec.updatedAt = new Date().toISOString();
  rec.updatedBy = by;
  save(list);
  return rec;
}

function deleteSop(id) {
  const list = load();
  const next = list.filter((r) => r.id !== id);
  if (next.length === list.length) return false;
  save(next);
  return true;
}

module.exports = { listSops, getSop, createSop, updateSop, deleteSop, summary };

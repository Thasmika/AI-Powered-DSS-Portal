/**
 * Module 1.1 - data of the 4-step flow, kept in <data>/cbm/ (on the persistent Docker volume):
 *   commitments.json  the Minimum Billable Commitment list in use (the last uploaded file) + upload history
 *   drafts.json       Summaries made in step 3 that are waiting for step 4 (kept 3 days, at most 30)
 *   state.json        values remembered between days (last HOLD CBM)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dataPath } = require('../paths');

const FILE = {
  commitments: dataPath('cbm', 'commitments.json'),
  drafts: dataPath('cbm', 'drafts.json'),
  state: dataPath('cbm', 'state.json'),
};
const DRAFT_DAYS = 3;
const MAX_DRAFTS = 30;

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
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

/* ---------- Minimum Billable Commitment list ---------- */
const getCommitments = () => readJson(FILE.commitments, { current: null, history: [] }).current;

function saveCommitments(rec) {
  const all = readJson(FILE.commitments, { current: null, history: [] });
  const current = { ...rec, id: crypto.randomUUID() };
  const history = [{ fileName: current.fileName, uploadedAt: current.uploadedAt, uploadedBy: current.uploadedBy, count: current.rows.length }, ...(all.history || [])].slice(0, 50);
  writeJson(FILE.commitments, { current, history });
  return current;
}
const commitmentHistory = () => readJson(FILE.commitments, { history: [] }).history || [];

/* ---------- step 3 drafts ---------- */
function liveDrafts() {
  const cutoff = Date.now() - DRAFT_DAYS * 864e5;
  return readJson(FILE.drafts, []).filter((d) => Date.parse(d.createdAt) > cutoff);
}
function saveDraft(summary, createdBy) {
  const draft = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), createdBy, summary };
  writeJson(FILE.drafts, [draft, ...liveDrafts()].slice(0, MAX_DRAFTS));
  return draft;
}
const getDraft = (id) => liveDrafts().find((d) => d.id === id) || null;

/* ---------- remembered values ---------- */
const getState = () => readJson(FILE.state, { holdCbm: 0 });
const setState = (patch) => {
  const next = { ...getState(), ...patch };
  writeJson(FILE.state, next);
  return next;
};

module.exports = { getCommitments, saveCommitments, commitmentHistory, saveDraft, getDraft, getState, setState };

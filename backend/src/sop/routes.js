/**
 * Module 2 – SOP Generator API (mounted at /api/sop).
 *
 *   GET    /options            verticals, entities, optional sections, AI status
 *   POST   /generate           runs the LangGraph agent; streams progress as Server-Sent Events, saves the SOP
 *   GET    /list               saved SOPs (newest first)
 *   GET    /:id                one SOP (form + full SOP)
 *   PUT    /:id                save edits made in the editor
 *   DELETE /:id                remove (admin, or the person who created it)
 *   GET    /:id/docx           download the Word document
 */
const express = require('express');
const { ENTITIES, OPTIONS, TEMPLATES, verticals, findGaps, sopDate } = require('./library');
const { runSopAgent, aiErrorMessage, aiReady, providerLabel } = require('./agent');
const { buildSopDocx, sopFileName } = require('./docx');
const store = require('./store');

const router = express.Router();
const who = (req) => req.user.fullName || req.user.username;
const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);

router.get('/options', (req, res) =>
  res.json({
    verticals: verticals(),
    entities: Object.values(ENTITIES).map((e) => ({ key: e.key, label: e.label, short: e.short, head: e.head })),
    options: OPTIONS,
    ai: { configured: aiReady(), model: providerLabel() },
  })
);

function cleanForm(body) {
  const b = body || {};
  const form = {
    templateKey: str(b.templateKey, 40),
    entity: str(b.entity, 20),
    clientName: str(b.clientName, 160),
    clientShort: str(b.clientShort, 80),
    clientCode: str(b.clientCode, 20).toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
    verticalText: str(b.verticalText, 160),
    procedure: str(b.procedure, 160),
    version: str(b.version, 6) || '01',
    effectiveDate: str(b.effectiveDate, 20),
    preparedDate: str(b.preparedDate, 20),
    preparedBy: str(b.preparedBy, 80),
    headName: str(b.headName, 80),
    headEmail: str(b.headEmail, 120),
    headPhone: str(b.headPhone, 40),
    notes: str(b.notes, 15000),
    options: {},
  };
  for (const o of OPTIONS) form.options[o.key] = !!b.options?.[o.key];
  if (!TEMPLATES[form.templateKey]) throw new Error('Choose the business vertical.');
  if (!ENTITIES[form.entity]) throw new Error('Choose the entity / site.');
  if (!form.clientName) throw new Error('Enter the client name.');
  return form;
}

router.post('/generate', async (req, res) => {
  let form;
  try {
    form = cleanForm(req.body);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  try {
    const { sop, warnings } = await runSopAgent(form, send, abort.signal);
    if (abort.signal.aborted) return res.end();
    const rec = store.createSop({ form, sop, warnings, createdBy: who(req), createdByUser: req.user.username });
    send({ type: 'done', id: rec.id, warnings });
  } catch (e) {
    if (abort.signal.aborted) return res.end();
    console.error('SOP generation failed:', e?.message || e);
    send({ type: 'error', error: aiErrorMessage(e) });
  }
  res.end();
});

router.get('/list', (req, res) => res.json(store.listSops()));

router.get('/:id', (req, res) => {
  const rec = store.getSop(req.params.id);
  if (!rec) return res.status(404).json({ error: 'SOP not found.' });
  res.json(rec);
});

/**
 * Copies JSON sent by the browser, keeping only plain data: objects, arrays, strings, numbers, booleans, null.
 * Drops __proto__ / constructor / prototype keys and refuses very deep or very large documents.
 */
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function plainData(v, budget = { nodes: 60000 }, depth = 0) {
  if (--budget.nodes < 0 || depth > 10) throw new Error('The SOP is too large to save.');
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') return v.slice(0, 20000);
  if (Array.isArray(v)) return v.slice(0, 2000).map((x) => plainData(x, budget, depth + 1));
  if (typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (!BAD_KEYS.has(k) && x !== undefined) out[k.slice(0, 80)] = plainData(x, budget, depth + 1);
    return out;
  }
  return null;
}
const text = (v) => (v == null ? '' : String(v));

/** Saves the edited SOP. Structure is checked; gaps are recalculated (AI questions are kept). */
router.put('/:id', (req, res) => {
  const rec = store.getSop(req.params.id);
  if (!rec) return res.status(404).json({ error: 'SOP not found.' });
  let sop;
  try {
    sop = plainData(req.body?.sop);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const ok =
    sop &&
    sop.meta &&
    Array.isArray(sop.sections) &&
    Array.isArray(sop.annexures) &&
    Array.isArray(sop.definitions) &&
    Array.isArray(sop.versions) &&
    sop.sections.every((s) => Array.isArray(s.steps));
  if (!ok || typeof sop.meta !== 'object' || Array.isArray(sop.meta)) return res.status(400).json({ error: 'The SOP is incomplete and was not saved.' });
  // The Word file, the editor and the AI Assistant read these as text.
  for (const s of sop.sections) {
    s.title = text(s.title);
    s.steps = s.steps.map((st) => ({ ...(st && typeof st === 'object' ? st : {}), activity: text(st?.activity), measurement: text(st?.measurement), responsibility: text(st?.responsibility) }));
  }
  for (const a of sop.annexures) if (a && typeof a === 'object') a.title = text(a.title);
  sop.objective = text(sop.objective);
  if (!sop.responsibilities || typeof sop.responsibilities !== 'object' || Array.isArray(sop.responsibilities)) sop.responsibilities = { ...(rec.sop.responsibilities || {}) };
  sop.meta.docId = sop.meta.docId || rec.sop.meta.docId;
  for (const k of ['effectiveDate', 'preparedDate', 'reviewDate', 'approvalDate']) sop.meta[k] = sopDate(sop.meta[k]) || sop.meta[k];
  const questions = (sop.gaps || []).filter((g) => g.field === 'question');
  sop.gaps = [...findGaps(sop), ...questions];
  const saved = store.updateSop(rec.id, sop, who(req));
  res.json(saved);
});

router.delete('/:id', (req, res) => {
  const rec = store.getSop(req.params.id);
  if (!rec) return res.status(404).json({ error: 'SOP not found.' });
  // The creator is matched by username (older SOPs saved only the display name).
  const mine = rec.createdByUser ? rec.createdByUser === req.user.username : rec.createdBy === who(req);
  if (req.user.role !== 'admin' && !mine) return res.status(403).json({ error: 'Only an admin or the person who created this SOP can remove it.' });
  store.deleteSop(rec.id);
  res.json({ ok: true });
});

router.get('/:id/docx', async (req, res) => {
  const rec = store.getSop(req.params.id);
  if (!rec) return res.status(404).json({ error: 'SOP not found.' });
  try {
    const buf = await buildSopDocx(rec.sop);
    const name = sopFileName(rec.sop);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.setHeader('X-File-Name', encodeURIComponent(name));
    res.send(buf);
  } catch (e) {
    console.error('DOCX build failed:', e);
    res.status(500).json({ error: 'The Word document could not be built.' });
  }
});

module.exports = router;

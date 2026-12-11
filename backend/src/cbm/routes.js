/**
 * Module 1.1 - CBM Utilization Report, 4-step flow (mounted at /api/cbm, behind login).
 *
 *   POST /check                 step 1: reads one Client_Temperature-Wise_CBM_Report file   (form field "file")
 *   GET  /commitments           step 2: the Minimum Billable Commitment list in use (or null)
 *   POST /commitments           step 2: upload a new list; it replaces the old one from now on (form field "file")
 *   POST /analyse               step 3: the 9 CBM reports (form field "files") + holdCbm -> Summary (saved as a draft)
 *   GET  /drafts/:id            a draft Summary
 *   POST /drafts/:id/proceed    step 4: { reportDate } -> builds and saves the Utilization Report from the draft
 *
 * The Summary Excel file is made in the browser (frontend/src/cbm/summaryExcel.js) from the Summary JSON.
 */
const express = require('express');
const multer = require('multer');
const { rateLimit } = require('../rateLimit');
const { readCbmReport, readCommitments, SITES } = require('./readFiles');
const { buildSummary } = require('./buildSummary');
const cbmStore = require('./store');
const store = require('../store');
const { buildReport } = require('../report');

const router = express.Router();
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const who = (req) => req.user.fullName || req.user.username;

const excelOnly = (req, file, cb) => {
  const ok = /\.(xlsx|xlsm|xls)$/i.test(file.originalname);
  cb(ok ? null : new Error(`${file.originalname} is not an Excel file (.xlsx, .xlsm or .xls).`), ok);
};
const one = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 5 }, fileFilter: excelOnly }).single('file');
const many = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 20, fields: 5 }, fileFilter: excelOnly }).array('files', 20);
const limit = rateLimit({ windowMs: 10 * 60 * 1000, max: 120, key: (req) => req.user?.username, message: 'Too many uploads. Please wait a few minutes and try again.' });

/** Runs a multer handler and turns its errors into a 400 answer. */
const withUpload = (handler) => (req, res, next) =>
  handler(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_COUNT' ? 'Too many files in one upload.' : err.message });
    next();
  });

/** Minimum list shown on the report: clients with at least one minimum. */
const reportMins = (c) =>
  (c?.rows || [])
    .filter((m) => [m.below25, m.ambient, m.cold].some((v) => Number(v) > 0))
    .map((m) => ({ site: m.site, code: m.code, client: m.client, below25: m.below25, ambient: m.ambient, cold: m.cold }));

router.post('/check', limit, withUpload(one), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });
  try {
    const rep = readCbmReport(req.file.buffer, req.file.originalname);
    res.json({ site: rep.site, siteName: rep.siteName, date: rep.date, clients: rep.clients.length, total: rep.total, fileName: rep.fileName });
  } catch (e) {
    res.status(422).json({ error: e.message });
  }
});

router.get('/commitments', (req, res) => res.json({ current: cbmStore.getCommitments(), history: cbmStore.commitmentHistory(), state: cbmStore.getState(), sites: SITES }));

router.post('/commitments', limit, withUpload(one), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });
  try {
    const parsed = readCommitments(req.file.buffer, req.file.originalname);
    const current = cbmStore.saveCommitments({ ...parsed, uploadedAt: new Date().toISOString(), uploadedBy: who(req) });
    res.json({ current, history: cbmStore.commitmentHistory() });
  } catch (e) {
    res.status(422).json({ error: e.message });
  }
});

router.post('/analyse', limit, withUpload(many), (req, res) => {
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: 'Upload the 9 CBM reports first.' });
  const commitments = cbmStore.getCommitments();
  if (!commitments) return res.status(400).json({ error: 'Upload the Minimum Billable Commitment file in step 2 first.' });
  const holdCbm = Number(req.body.holdCbm || 0);
  if (!Number.isFinite(holdCbm) || holdCbm < 0 || holdCbm > 100000) return res.status(400).json({ error: 'HOLD CBM must be a number of 0 or more.' });
  try {
    const reports = [];
    const seen = new Map();
    for (const f of files) {
      const rep = readCbmReport(f.buffer, f.originalname);
      if (seen.has(rep.site)) throw new Error(`${f.originalname} and ${seen.get(rep.site)} are both for site ${rep.site}. Keep only one.`);
      seen.set(rep.site, f.originalname);
      reports.push(rep);
    }
    const summary = buildSummary(reports, commitments, store.getSettings(), holdCbm);
    cbmStore.setState({ holdCbm });
    const draft = cbmStore.saveDraft(summary, who(req));
    res.json({ draftId: draft.id, summary });
  } catch (e) {
    res.status(422).json({ error: e.message });
  }
});

router.get('/drafts/:id', (req, res) => {
  const draft = cbmStore.getDraft(req.params.id);
  if (!draft) return res.status(404).json({ error: 'This Summary has expired. Run Analyse again.' });
  res.json(draft);
});

router.post('/drafts/:id/proceed', (req, res) => {
  const draft = cbmStore.getDraft(req.params.id);
  if (!draft) return res.status(404).json({ error: 'This Summary has expired. Run Analyse again.' });
  const reportDate = String(req.body?.reportDate || draft.summary.date || '');
  if (!ISO_DATE.test(reportDate)) return res.status(400).json({ error: 'Choose the report date.' });
  const { summary } = draft;
  const result = buildReport(summary.inputs, store.getSettings());
  // The report shows the minimum list the Summary was made with.
  const minCommitments = reportMins({ rows: summary.minRows });
  if (minCommitments.length) result.minCommitments = minCommitments;
  const { report, replaced } = store.saveReport({
    reportDate,
    source: 'generated',
    fileName: `Generated Summary (${summary.files.length} CBM reports)`,
    sheetName: 'Summary',
    uploadedBy: who(req),
    uploadedAt: new Date().toISOString(),
    inputs: summary.inputs,
    sources: summary.sources,
    warnings: summary.warnings,
    minCommitments: minCommitments.length ? minCommitments : undefined,
    summary,
    result,
  });
  res.json({ id: report.id, replaced });
});

module.exports = router;

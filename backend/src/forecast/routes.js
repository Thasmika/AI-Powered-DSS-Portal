/**
 * Module 1.2 - KFC Activewear Volume Forecast API (mounted at /api/forecast, behind login).
 *
 *   GET    /          saved forecasts (newest inventory date first)
 *   GET    /:id       one forecast (full calculated result)
 *   POST   /          save a forecast calculated in the browser: { result, materialName, momName, maskName?, maskreName? }
 *                     (replaces the forecast with the same inventory date)
 *   DELETE /:id       remove (admin), with its share links
 * Share links (picture / Excel) are in server.js: GET / POST /api/forecast/:id/shares.
 */
const express = require('express');
const store = require('./store');
const shares = require('../shares');

const router = express.Router();
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isNumArray = (a, n) => Array.isArray(a) && a.length === n && a.every((v) => typeof v === 'number' && Number.isFinite(v));
const str = (v, max = 260) => String(v ?? '').trim().slice(0, max);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
/** Every leaf of a nested object/array is a number or null (NaN / Infinity arrive as null in JSON). */
function numbersOnly(v, depth = 0) {
  if (v === null || isNum(v)) return true;
  if (depth > 6 || !v || typeof v !== 'object') return false;
  return Object.values(v).every((x) => numbersOnly(x, depth + 1));
}
const MONTH_LABEL = /^[A-Za-z]{3}-\d{2}$/; // e.g. Jan-26 (engine.js absLabel)

/**
 * Checks the parts of the result that the list, the report page, the share file names and the AI Assistant rely on.
 * The result comes from the browser, so every value that is shown on a page must have the expected type.
 */
function checkResult(r) {
  if (!r || typeof r !== 'object') return 'The forecast is missing.';
  if (!Array.isArray(r.horizon) || !r.horizon.length || r.horizon.length > 24) return 'The forecast months are missing.';
  if (!r.horizon.every((h) => h && typeof h.label === 'string' && MONTH_LABEL.test(h.label) && Number.isInteger(h.abs) && h.abs > 0)) {
    return 'The forecast months are not valid.';
  }
  if (!r.inventory || !ISO_DATE.test(String(r.inventory.date || ''))) return 'Enter the MKRE inventory date before saving.';
  if (!['pfc', 'kfc', 'total'].every((k) => isNum(r.inventory[k]))) return 'The MKRE inventory figures are not valid.';
  if (r.openingLabel != null && !MONTH_LABEL.test(String(r.openingLabel))) return 'The forecast months are not valid.';
  const n = r.horizon.length;
  const s = r.storage;
  if (!s || typeof s.opening !== 'number' || !['inboundCbm', 'outboundCbm', 'storageCbm', 'inboundYdsFS', 'outboundYds'].every((k) => isNumArray(s[k], n))) {
    return 'The forecast storage figures are not valid.';
  }
  if (!r.cbm || !r.yards || !Array.isArray(r.notes) || !r.assumptions) return 'The forecast is incomplete.';
  if (!numbersOnly(r.cbm) || !numbersOnly(r.yards)) return 'The forecast CBM / yards figures are not valid.';
  const noteOk = (n) => n && typeof n === 'object' && (n.qty == null || isNum(n.qty)) && ['type', 'source', 'reason', 'unit'].every((k) => n[k] == null || typeof n[k] === 'string');
  if (r.notes.length > 5000 || !r.notes.every(noteOk)) return 'The forecast notes are not valid.';
  return null;
}

router.get('/', (req, res) => res.json(store.listForecasts()));

router.get('/:id', (req, res) => {
  const rec = store.getForecast(req.params.id);
  if (!rec) return res.status(404).json({ error: 'Forecast not found.' });
  res.json(rec);
});

router.post('/', (req, res) => {
  const { result, materialName, momName, maskName, maskreName } = req.body || {};
  const bad = checkResult(result);
  if (bad) return res.status(400).json({ error: bad });
  const { forecast, replaced } = store.saveForecast({
    result,
    materialName: str(materialName),
    momName: str(momName),
    maskName: str(maskName),
    maskreName: str(maskreName),
    savedBy: req.user.fullName || req.user.username,
  });
  res.json({ id: forecast.id, replaced });
});

router.delete('/:id', (req, res) => {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Only an admin can do this.' });
  if (!store.deleteForecast(req.params.id)) return res.status(404).json({ error: 'Forecast not found.' });
  shares.removeReportShares(`forecast:${req.params.id}`); // its share links (server.js) go too
  res.json({ ok: true });
});

module.exports = router;

/**
 * Saved forecasts for Module 1.2 - KFC Activewear Volume Forecast,
 * in <data>/kfc-forecast/forecasts.json (on the persistent Docker volume).
 *
 * The forecast is calculated in the browser (frontend/src/forecast/engine.js); the client files never
 * leave the user's computer. Only the calculated result is saved here, so it can be opened again,
 * downloaded as Excel and used by the AI Assistant. One forecast is kept per MKRE inventory date.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { dataPath } = require('../paths');
const FILE = dataPath('kfc-forecast', 'forecasts.json');

function load() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return [];
  }
}
function save(list) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(list));
  fs.renameSync(`${FILE}.tmp`, FILE);
}

const sum = (a) => (a || []).reduce((s, v) => s + (Number(v) || 0), 0);

const summary = (r) => {
  const s = r.result.storage;
  const h = r.result.horizon;
  const peak = Math.max(...s.storageCbm);
  return {
    id: r.id,
    inventoryDate: r.result.inventory.date,
    firstMonth: h[0].label,
    lastMonth: h[h.length - 1].label,
    months: h.length,
    opening: s.opening,
    inboundCbm: sum(s.inboundCbm),
    outboundCbm: sum(s.outboundCbm),
    peakStorage: peak,
    peakMonth: h[s.storageCbm.indexOf(peak)].label,
    closingStorage: s.storageCbm[s.storageCbm.length - 1],
    warnings: (r.result.notes || []).filter((n) => n.type === 'warning').length,
    materialName: r.materialName,
    momName: r.momName,
    savedBy: r.savedBy,
    savedAt: r.savedAt,
  };
};

const listForecasts = () =>
  load()
    .map(summary)
    .sort((a, b) => b.inventoryDate.localeCompare(a.inventoryDate) || b.savedAt.localeCompare(a.savedAt));

const getForecast = (id) => load().find((r) => r.id === id) || null;

/** Saves a forecast; replaces the one with the same inventory date. */
function saveForecast({ result, materialName, momName, maskName, maskreName, savedBy }) {
  const list = load();
  const date = result.inventory.date;
  const old = list.findIndex((r) => r.result.inventory.date === date);
  const rec = { id: crypto.randomUUID(), result, materialName, momName, maskName, maskreName, savedBy, savedAt: new Date().toISOString() };
  if (old >= 0) list.splice(old, 1, rec);
  else list.push(rec);
  save(list);
  return { forecast: rec, replaced: old >= 0 };
}

function deleteForecast(id) {
  const list = load();
  const i = list.findIndex((r) => r.id === id);
  if (i < 0) return false;
  list.splice(i, 1);
  save(list);
  return true;
}

module.exports = { listForecasts, getForecast, saveForecast, deleteForecast, summary };

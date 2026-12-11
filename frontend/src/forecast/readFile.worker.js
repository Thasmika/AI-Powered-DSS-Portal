/*
 * Reads one uploaded Excel file off the main thread, so the page stays responsive.
 * Files are read in the browser and never uploaded.
 *
 * MASK / MASKRE inventory exports are read with the low-memory streaming reader (inventory.js):
 * the MASKRE export alone would need 700 MB+ with a full Excel library. Other files (the client's
 * Material Forecast and MoM Projection, which are small) are read with SheetJS.
 *
 * In:  { buf: ArrayBuffer, name }
 * Out: { kind: 'inventory', inv }                    a Corber MASK / MASKRE inventory export
 *      { kind: 'workbook', sheets, sheetNames }     any other workbook, as { sheetName: rows } for engine.js
 *      { error }
 */
import * as XLSX from 'xlsx';
import { inventoryFromXlsx } from './inventory.js';

self.onmessage = (e) => {
  const bytes = new Uint8Array(e.data.buf);
  try {
    const inv = inventoryFromXlsx(bytes);
    if (inv) {
      self.postMessage({ kind: 'inventory', inv });
      return;
    }
    const wb = XLSX.read(bytes, { type: 'array', dense: true, cellDates: false });
    const sheets = {};
    wb.SheetNames.forEach((n) => {
      sheets[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null });
    });
    self.postMessage({ kind: 'workbook', sheets, sheetNames: wb.SheetNames });
  } catch (err) {
    self.postMessage({ error: err?.message || String(err) });
  }
};

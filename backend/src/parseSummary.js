const XLSX = require('xlsx');

/**
 * Reads the daily "Summary" Excel sheet and pulls out the CBM figures the report needs.
 *
 * Rows are found by their label in column A (not by fixed cell addresses), so the sheet
 * still works if rows move up or down. Values are the numbers Excel last calculated and
 * saved in the file (the sheet's formulas link to other workbooks, so the file must be
 * saved after its links have refreshed).
 *
 * Returns { inputs, sources, warnings, sheetName } where
 *   inputs[siteKey] = { actual, commit }   (commit = occupied with min. bill commitment)
 *   sources         = [{ key, label, field, cell, value }]  (what was read, for the audit view)
 */

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(+v) ? +v : null);

function parseSummary(buffer, fileName = '') {
  let wb;
  try {
    wb = XLSX.read(buffer, { type: 'buffer', cellFormula: false, cellHTML: false });
  } catch (e) {
    throw new Error('This file could not be opened as an Excel workbook.');
  }

  const sheetName = wb.SheetNames.find((n) => norm(n) === 'summary') || wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  if (!ws || !ws['!ref']) throw new Error(`The sheet "${sheetName}" is empty.`);

  const range = XLSX.utils.decode_range(ws['!ref']);
  const cellAt = (r, c) => ws[XLSX.utils.encode_cell({ r, c })];
  const valAt = (r, c) => {
    const cell = cellAt(r, c);
    return cell ? cell.v : null;
  };
  const addr = (r, c) => XLSX.utils.encode_cell({ r, c });
  const COL = { A: 0, B: 1, C: 2, D: 3 };

  /** First row (at or after `from`) whose column-A label matches. */
  const findRow = (label, { from = range.s.r, startsWith = false } = {}) => {
    const want = norm(label);
    for (let r = from; r <= range.e.r; r++) {
      const a = norm(valAt(r, COL.A));
      if (startsWith ? a.startsWith(want) : a === want) return r;
    }
    return -1;
  };

  const inputs = {};
  const sources = [];
  const missing = [];
  const warnings = [];

  const read = (key, label, field, r, col) => {
    const v = num(valAt(r, COL[col]));
    sources.push({ key, label, field, cell: addr(r, COL[col]), value: v });
    return v;
  };

  /* ---- Sri Lanka sites: column C = Actual CBM, column D = Occupied CBM with Min bill Commit ---- */
  const SL = [
    ['PFC', 'NUGE'],
    ['KFC', 'KFC'],
    ['OFC', 'LPPL'],
    ['EGF', 'EGF'],
    ['LPSP', 'LPSP'],
    ['COLD', 'Cold Room'],
  ];
  for (const [key, label] of SL) {
    const r = findRow(label);
    if (r < 0) {
      missing.push(`"${label}" row`);
      continue;
    }
    const actual = read(key, label, 'Actual CBM', r, 'C');
    let commit = read(key, label, 'Occupied CBM with Min bill Commit', r, 'D');
    if (actual == null) missing.push(`${label} Actual CBM (${addr(r, COL.C)})`);
    if (commit == null) {
      commit = actual;
      warnings.push(`${label}: no "Occupied with Min bill Commit" value in ${addr(r, COL.D)}, so Actual CBM was used.`);
    }
    inputs[key] = { actual, commit };
  }

  /* ---- EGF_CW (Expo Global Freeport CW): value in column B ---- */
  {
    const r = findRow('EGF_CW');
    if (r < 0) missing.push('"EGF_CW" row');
    else {
      const v = read('EGF_CW', 'EGF_CW', 'CBM', r, 'B');
      if (v == null) missing.push(`EGF_CW CBM (${addr(r, COL.B)})`);
      inputs.EGF_CW = { actual: v, commit: v };
    }
  }

  /* ---- Orugodawatta Below 25: Total row of the "Client Code Below 25" table.
         The row under "Total" excludes SUNSMD and DRDNS and is what the report uses. ---- */
  {
    const head = findRow('Client Code Below 25');
    const total = head < 0 ? -1 : findRow('Total', { from: head + 1 });
    if (total < 0) missing.push('"Client Code Below 25" table Total row');
    else {
      const below = total + 1;
      const useBelow = num(valAt(below, COL.B)) != null && num(valAt(below, COL.D)) != null && !norm(valAt(below, COL.A));
      const r = useBelow ? below : total;
      const label = useBelow ? 'Below 25 (excl. SUNSMD & DRDNS)' : 'Below 25 Total';
      const actual = read('BELOW25', label, 'Inventory CBM', r, 'B');
      const commit = read('BELOW25', label, 'Billable CBM', r, 'D');
      if (actual == null || commit == null) missing.push(`Below 25 totals (${addr(r, COL.B)} / ${addr(r, COL.D)})`);
      inputs.BELOW25 = { actual, commit: commit ?? actual };
      if (!useBelow) warnings.push('Below 25: the "excluding SUNSMD & DRDNS" row was not found, so the full Total row was used.');
    }
  }

  /* ---- Overseas warehouses: value in column B ---- */
  const OVERSEAS = [
    ['INDIA', 'India Bhiwandi Warehouse'],
    ['ID_MARUNDA', 'Indonesia Marunda Warehouse', true],
    ['ID_BATAM', 'Indonesia Batam Warehouse'],
    ['ID_TOPJAYA', 'Indonesia Top Jaya Warehouse', true],
    ['MY_BR', 'Malaysia Bukit Raja Warehouse'],
    ['MY_JB', 'Malaysia Johor Bahru Warehouse'],
  ];
  for (const [key, label, optional] of OVERSEAS) {
    const r = findRow(label);
    if (r < 0) {
      if (optional) inputs[key] = { actual: 0, commit: 0 };
      else missing.push(`"${label}" row`);
      continue;
    }
    let v = read(key, label, 'CBM', r, 'B');
    if (v == null) {
      if (optional) v = 0;
      else missing.push(`${label} CBM (${addr(r, COL.B)})`);
    }
    inputs[key] = { actual: v, commit: v };
  }

  if (missing.length) {
    const err = new Error(
      `This does not look like the daily Summary sheet, or some values are empty. Could not read: ${missing.join('; ')}.`
    );
    err.details = missing;
    throw err;
  }

  return { inputs, sources, warnings, sheetName, fileName };
}

module.exports = { parseSummary };

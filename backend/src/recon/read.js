/**
 * Module 1.4 - reading one uploaded report (Excel .xlsx / .xlsm or CSV) into a table, and recognising what it is.
 * Runs inside a worker thread (readWorker.js) so big files never slow the portal down for other users.
 *
 * Every cell is kept as text (or null), the header row is found automatically (Korber exports have a title row
 * above the headers), and the report is recognised from its columns: file names and sheet names do not matter.
 * Only the columns the matching rules use are kept, to save memory.
 */
const XLSX = require('xlsx');

const ERRORS = { 0: '#NULL!', 7: '#DIV/0!', 15: '#VALUE!', 23: '#REF!', 29: '#NAME?', 36: '#NUM!', 42: '#N/A', 43: '#GETTING_DATA' };

/** Columns used by the rules, the recognition and the file list (everything else is dropped after reading). */
const KEEP = new Set([
  // client systems
  'GTIN', 'On Hand Qty (Sum)', 'Storage Unit', 'Total Stock', 'Material', 'Physical inventory', 'Item number', 'Plant',
  'St Location', 'Material Type', 'FG Code', 'Total stock', 'Unit', 'Size/Grid', 'SO', 'LI', 'Sales order UR Stock',
  'Base Unit of Measure',
  // Korber
  'Client Code', 'Item Number', 'Inventory Type', 'Actual Qty', 'Size', 'Client So', 'Client So Line', 'Pallet',
  'Downloaded Date',
]);

const pad = (n) => String(n).padStart(2, '0');

/** A cell as text, the way the reports' text appears in Excel (numbers in full, no thousands separators). */
function cellText(c) {
  if (!c || c.v === undefined || c.v === null) return null;
  switch (c.t) {
    case 's':
    case 'str':
      return c.v === '' ? null : String(c.v);
    case 'n':
      return String(c.v);
    case 'b':
      return c.v ? 'True' : 'False';
    case 'e':
      return ERRORS[c.v] || '#ERROR';
    case 'd': {
      const d = c.v;
      if (!(d instanceof Date) || Number.isNaN(d.getTime())) return null;
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }
    default:
      return c.v === '' ? null : String(c.v);
  }
}

function sheetCount(buf) {
  const wb = XLSX.read(buf, { type: 'buffer', bookSheets: true });
  return wb.SheetNames.length;
}

/** All rows of one worksheet as arrays of text/null, starting at A1. */
function xlsxRows(buf, sheet, progress) {
  progress && progress(0, 0, 'Opening workbook');
  const wb = XLSX.read(buf, {
    type: 'buffer', dense: true, cellDates: true, cellNF: false, cellText: false, cellHTML: false, cellFormula: false,
    cellStyles: false, sheets: sheet,
  });
  const ws = wb.Sheets[wb.SheetNames[sheet]];
  if (!ws || !ws['!ref']) return [];
  const range = XLSX.utils.decode_range(ws['!ref']);
  const data = ws['!data'] || [];
  const width = range.e.c + 1;
  const total = range.e.r + 1;
  const rows = new Array(total);
  for (let r = 0; r < total; r++) {
    const src = data[r];
    const row = new Array(width).fill(null);
    if (src) for (let c = 0; c < width; c++) row[c] = cellText(src[c]);
    rows[r] = row;
    if (progress && r % 5000 === 0) progress(r, total, 'Reading rows');
  }
  return rows;
}

/** CSV text: UTF-8 (with or without BOM) or Windows-1252; comma, semicolon, tab or pipe separated. */
function decode(buf) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

function sniffDelimiter(sample) {
  const lines = sample.split(/\r\n|\n|\r/).filter((l) => l.length).slice(0, 20);
  let best = ',';
  let bestScore = -1;
  for (const d of [',', ';', '\t', '|']) {
    const counts = lines.map((l) => {
      let n = 0;
      let q = false;
      for (const ch of l) {
        if (ch === '"') q = !q;
        else if (ch === d && !q) n++;
      }
      return n;
    });
    if (!counts.length || !counts[0]) continue;
    const same = counts.filter((n) => n === counts[0]).length;
    const score = same * 1000 + counts[0];
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

function csvRows(buf) {
  const text = decode(buf);
  const d = sniffDelimiter(text.slice(0, 20000));
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else q = false;
      } else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === d) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.map((r) => r.map((v) => (v === '' ? null : v)));
}

/** The header is the first of the top 15 rows that is at least 40% filled (and has 2+ cells). */
function headerRow(rows, width) {
  for (let i = 0; i < Math.min(15, rows.length); i++) {
    let nn = 0;
    for (const v of rows[i]) if (v !== null && v !== undefined) nn++;
    if (nn >= Math.max(2, width * 0.4)) return i;
  }
  return 0;
}

/**
 * Reads a report. Returns { columns: [all header names], cols: {name: [text|null]} (kept columns only), n }.
 * keepAll keeps every column (the SO-LI mapping upload uses its first two, whatever they are called).
 * progress(rowsRead, totalRows, phase) is called every few thousand rows.
 */
function readReport(buf, name = '', sheet = 0, progress, keepAll = false) {
  const lower = name.toLowerCase();
  let rows;
  if (buf[0] === 0x50 && buf[1] === 0x4b) rows = xlsxRows(buf, sheet, progress); // xlsx / xlsm are zip files, whatever the name
  else if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0)
    throw new Error('Old Excel 97-2003 (.xls) file. Open it in Excel and Save As .xlsx or .csv, then upload again.');
  else if (lower.endsWith('.csv') || !lower) rows = csvRows(buf);
  else throw new Error('Unsupported file type. Upload Excel (.xlsx) or CSV (.csv) files.');
  if (!rows.length) return { columns: [], cols: {}, n: 0 };

  let width = 0;
  for (const r of rows) if (r.length > width) width = r.length;
  const hdr = headerRow(rows, width);
  const seen = new Map();
  const columns = [];
  for (let j = 0; j < width; j++) {
    const raw = rows[hdr][j];
    const c = raw !== null && raw !== undefined ? String(raw).trim() : `Unnamed: ${j}`;
    const k = seen.get(c) || 0;
    columns.push(k ? `${c}.${k}` : c);
    seen.set(c, k + 1);
  }
  const keep = columns.map((c, j) => [c, j]).filter(([c]) => keepAll || KEEP.has(c));
  const cols = Object.fromEntries(keep.map(([c]) => [c, []]));
  let n = 0;
  for (let r = hdr + 1; r < rows.length; r++) {
    const row = rows[r];
    let any = false;
    for (let j = 0; j < row.length; j++) if (row[j] !== null && row[j] !== undefined) {
      any = true;
      break;
    }
    if (!any) continue; // fully empty rows are dropped
    for (const [c, j] of keep) cols[c].push(row[j] ?? null);
    n++;
  }
  progress && progress(rows.length, rows.length, 'Recognising report');
  return { columns, cols, n };
}

module.exports = { readReport, sheetCount, KEEP };

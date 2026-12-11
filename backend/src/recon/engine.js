/**
 * Module 1.4 - Weekly Inventory Reconciliation engine (Korber / HJ stock vs the client's SAP / IFS / AX stock).
 *
 * Rules come from the DSS team's manual process (Apperal.xlsx SOP + Inventory_Reconciliation_Process_Guide.xlsx)
 * and were checked by rebuilding every Week 48 and Week 49 summary figure from the raw reports.
 *
 * Flow: per client -> filter rows, build the Unique key, sum qty per key on both sides -> full outer join
 *       -> variance = HJ - client -> HJ+ / <client>+ / No Issue -> summary figures.
 *
 * A table is { columns: [header names], cols: { name: [text|null] }, n: rows } (see read.js).
 */
const fs = require('fs');
const path = require('path');
const { dataPath } = require('../paths');

const M_TO_YD = 1 / 0.9144; // Excel CONVERT(x,"m","yd")
const DEFAULT_TOL = 1e-6; // |variance| at or below this is "No Issue" (removes Excel floating-point noise only)

/* ------------------------------------------------------------------ master lists (Intimo SO-LI mapping, EGF fixes) */

const MASTER = dataPath('inventory-recon', 'master');
const SEED = path.join(__dirname, 'seed');

function ensureMaster() {
  fs.mkdirSync(MASTER, { recursive: true });
  for (const f of fs.readdirSync(SEED)) {
    const target = path.join(MASTER, f);
    if (f.endsWith('.csv') && !fs.existsSync(target)) fs.copyFileSync(path.join(SEED, f), target); // first start
  }
}

function parseCsvLine(line) {
  const out = [];
  let f = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        f += '"';
        i++;
      } else if (ch === '"') q = false;
      else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      out.push(f);
      f = '';
    } else f += ch;
  }
  out.push(f);
  return out;
}

/** Two-column master CSV (header row first) -> Map(first column -> second column). */
function loadPairs(file) {
  ensureMaster();
  const p = path.join(MASTER, file);
  const m = new Map();
  if (!fs.existsSync(p)) return m;
  const lines = fs.readFileSync(p, 'utf8').replace(/^﻿/, '').split(/\r?\n/);
  for (const line of lines.slice(1)) {
    if (!line) continue;
    const [a, b] = parseCsvLine(line);
    if (a === undefined || b === undefined || a === '' || b === '') continue;
    m.set(a.trim(), b.trim());
  }
  return m;
}

const csvCell = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

const loadSoLiMapping = () => loadPairs('so_li_mapping.csv');
const loadItemFix = () => loadPairs('egf_item_fix.csv');

/** Adds Shipping SO Line -> PRD SO LI pairs (first two columns of a table) to the master list. Returns total pairs. */
function saveSoLiMapping(table) {
  const cur = loadSoLiMapping();
  const [c1, c2] = table.columns;
  const a = S(table.cols[c1] || []);
  const b = S(table.cols[c2] || []);
  for (let i = 0; i < a.length; i++) if (a[i] && b[i] && a[i] !== '-') cur.set(a[i], b[i]);
  const lines = ['Shipping SO Line,PRD SO LI', ...[...cur].map(([k, v]) => `${csvCell(k)},${csvCell(v)}`)];
  const p = path.join(MASTER, 'so_li_mapping.csv');
  fs.writeFileSync(`${p}.tmp`, `${lines.join('\n')}\n`);
  fs.renameSync(`${p}.tmp`, p);
  return cur.size;
}

/* ------------------------------------------------------------------ text and numbers */

/** Text-normalise a column: blanks to '', trim, drop Excel's float tail '.0'. */
function S(arr) {
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    out[i] = v === null || v === undefined ? '' : String(v).trim().replace(/\.0$/, '');
  }
  return out;
}

const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
/** Numbers from text; '1,234.5' (thousands separators, common in CSV exports) counts as 1234.5. Not a number -> 0. */
function N(arr) {
  const out = new Float64Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (v === null || v === undefined) continue;
    const s = String(v).trim().replace(/(?<=\d),(?=\d{3}\b)/g, '');
    if (NUM_RE.test(s)) out[i] = Number(s);
  }
  return out;
}

/** Same summation as numpy (pairwise), so totals match the Excel / Python figures to the last digit. */
function pairwiseSum(a, lo = 0, n = a.length) {
  if (n < 8) {
    let res = -0;
    for (let i = lo; i < lo + n; i++) res += a[i];
    return res;
  }
  if (n <= 128) {
    const r = [a[lo], a[lo + 1], a[lo + 2], a[lo + 3], a[lo + 4], a[lo + 5], a[lo + 6], a[lo + 7]];
    let i;
    for (i = 8; i < n - (n % 8); i += 8) for (let j = 0; j < 8; j++) r[j] += a[lo + i + j];
    let res = r[0] + r[1] + (r[2] + r[3]) + (r[4] + r[5] + (r[6] + r[7]));
    for (; i < n; i++) res += a[lo + i];
    return res;
  }
  let n2 = Math.floor(n / 2);
  n2 -= n2 % 8;
  return pairwiseSum(a, lo, n2) + pairwiseSum(a, lo + n2, n - n2);
}
const sum = (a) => pairwiseSum(a);

/** numpy.round(x, 6): half to even. */
function round6(x) {
  const y = x * 1e6;
  const f = Math.floor(y);
  const d = y - f;
  const r = d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1;
  return r / 1e6;
}

const fmt2 = (v) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt0 = (v) => v.toLocaleString('en-US');

/** Storage location: '41' -> '0041', 'COMF' stays. */
const LOC = (arr) => S(arr).map((s) => (/^\d{1,3}$/.test(s) ? s.padStart(4, '0') : s));

/* ------------------------------------------------------------------ tables */

function col(t, ...names) {
  for (const n of names) if (t.cols[n]) return t.cols[n];
  throw new Error(`Column "${names.join('" / "')}" not found in the ${t.label || 'report'}. Check that the right report was uploaded.`);
}
const has = (t, n) => t.columns.includes(n);

function where(t, keep) {
  const cols = {};
  for (const [k, arr] of Object.entries(t.cols)) cols[k] = arr.filter((_, i) => keep[i]);
  return { ...t, cols, n: keep.reduce((s, k) => s + (k ? 1 : 0), 0) };
}

function concat(tables) {
  if (tables.length === 1) return tables[0];
  const names = [...new Set(tables.flatMap((t) => Object.keys(t.cols)))];
  const columns = [...new Set(tables.flatMap((t) => t.columns))];
  const cols = Object.fromEntries(names.map((c) => [c, tables.flatMap((t) => t.cols[c] || new Array(t.n).fill(null))]));
  return { columns, cols, n: tables.reduce((s, t) => s + t.n, 0), label: tables[0].label };
}

/** Counts of each value, most common first (first seen wins a tie). */
function counts(arr) {
  const m = new Map();
  for (const v of arr) m.set(v, (m.get(v) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
}

/* ------------------------------------------------------------------ recognising the reports */

const CLIENT_TYPES = {
  SAP_KFC_FAB: 'SAP - KFC Fabric (MAS Activewear / Kreeda)',
  SAP_PFC_FAB: 'SAP - PFC Fabric (MAS Activewear)',
  SAP_TRIMS: 'SAP - PFC Trims (MAS Activewear)',
  SAP_INTIMO: 'SAP - Intimo PFC Fabric (H056-0041)',
  SAP_LA: 'SAP - OFC Linea Aqua FG',
  SAP_MACTFG: 'SAP - OFC MACTFG / Linea Intimo FG',
  SAP_MFI: 'SAP - Tube MFI FG (H150-0139)',
  IFS_AMANTE: 'IFS - Amante Inventory Part In Stock',
  AX_WOVEN: 'AX - Hirdaramani Woven (HIRWVN)',
  AX_KNIT: 'AX - Hirdaramani Knit',
  SAP_OMEGA: 'SAP WM - Expo Lanka Peliyagoda stock (OMEGA Line)',
};
const KORBER_CODES = ['MASKRE', 'MASK', 'MASA', 'MASKTR', 'MKOO', 'LA', 'MACTFG', 'LIFT', 'AMANTE', 'HIES', 'OMEGA'];

const TRIM_LOCS = new Set(['0031', 'OFST', 'OMET', 'XLLT']);
const PFC_FAB_LOCS = new Set(['0041', 'COMF', 'XLLF', 'OFSF']);

function detectClient(t) {
  const c = new Set(t.columns);
  if (c.has('GTIN') && c.has('On Hand Qty (Sum)')) return 'IFS_AMANTE';
  if (c.has('Storage Unit') && c.has('Total Stock') && c.has('Material')) return 'SAP_OMEGA'; // SAP WM stock per roll
  if (c.has('Physical inventory') && c.has('Item number')) return c.has('Item name') || c.has('Style number') ? 'AX_KNIT' : 'AX_WOVEN';
  if (!(c.has('Plant') && c.has('Material'))) return null;
  const plantAll = S(t.cols.Plant);
  const keep = plantAll.map((p) => p !== '');
  const plants = new Set(plantAll.filter((p) => p !== ''));
  const locs = c.has('St Location') ? counts(LOC(t.cols['St Location']).filter((_, i) => keep[i])) : [];
  const mtype = c.has('Material Type') ? counts(S(t.cols['Material Type']).filter((_, i) => keep[i])) : [];
  const topLoc = locs.length ? locs[0][0] : '';
  const fg = mtype.length && ['FERT', 'HALB'].includes(mtype[0][0]);
  if (fg || c.has('FG Code')) {
    if (plants.size && [...plants].every((p) => p === 'D051' || p === 'D052')) return 'SAP_LA';
    if (locs.some(([l]) => l === '0139')) return 'SAP_MFI';
    return 'SAP_MACTFG';
  }
  if (TRIM_LOCS.has(topLoc)) return 'SAP_TRIMS';
  if (PFC_FAB_LOCS.has(topLoc)) return plants.size === 1 && plants.has('H056') ? 'SAP_INTIMO' : 'SAP_PFC_FAB';
  return 'SAP_KFC_FAB';
}

function detectKorber(t) {
  if (!t.cols['Client Code']) return null;
  const top = counts(S(t.cols['Client Code']));
  return top.length ? top[0][0] : null;
}

/* ------------------------------------------------------------------ core maths */

/** Sum per key, keys sorted (pandas groupby, Kahan compensated). '' keys are dropped. */
function groupSum(keys, qty) {
  const s = new Map();
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k === '') continue;
    let g = s.get(k);
    if (!g) s.set(k, (g = { sum: 0, comp: 0 }));
    const y = qty[i] - g.comp;
    const t = g.sum + y;
    g.comp = t - g.sum - y;
    if (g.comp !== g.comp) g.comp = 0;
    g.sum = t;
  }
  return new Map([...s.keys()].sort(byText).map((k) => [k, s.get(k).sum]));
}
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The compare table: one line per Unique Code with HJ qty, client qty, Variance (HJ - client) and Status,
 * differences first (largest first), then the matching lines. Columns: code, hj, cl, v, st (+ common, remark for Intimo).
 */
function compare(hjKey, hjQty, clKey, clQty, tol, L) {
  const H = groupSum(hjKey, hjQty);
  const C = groupSum(clKey, clQty);
  const keys = [...H.keys()];
  for (const k of C.keys()) if (!H.has(k)) keys.push(k);
  const rows = [];
  for (const k of keys) {
    const hj = H.get(k) ?? 0;
    const cl = C.get(k) ?? 0;
    if (hj === 0 && cl === 0) continue;
    const v = round6(hj - cl);
    rows.push({ code: k, hj, cl, v, st: v > tol ? 'HJ+' : v < -tol ? `${L}+` : 'No Issue' });
  }
  const order = (r) => (r.st === 'No Issue' ? 1 : 0);
  rows.sort((a, b) => order(a) - order(b) || Math.abs(b.v) - Math.abs(a.v));
  return rows;
}

function newResult(cfg) {
  return {
    rid: cfg.rid, site: cfg.site, customer: cfg.customer, status: 'ok', client_label: cfg.label,
    client_qty: 0, client_lines: 0, hj_qty: 0, hj_lines: 0, client_plus: 0, client_plus_lines: 0, hj_plus: 0, hj_plus_lines: 0,
    table: null, extra_rows: [], notes: [],
  };
}
const variance = (r) => r.client_plus + r.hj_plus;
const varianceLines = (r) => r.client_plus_lines + r.hj_plus_lines;

function fill(res, t) {
  const L = res.client_label;
  res.table = t;
  res.client_qty = sum(Float64Array.from(t, (r) => r.cl));
  res.hj_qty = sum(Float64Array.from(t, (r) => r.hj));
  res.client_lines = t.filter((r) => r.cl > 0).length;
  res.hj_lines = t.filter((r) => r.hj > 0).length;
  const cp = t.filter((r) => r.st === `${L}+`);
  const hp = t.filter((r) => r.st === 'HJ+');
  res.client_plus = -sum(Float64Array.from(cp, (r) => r.v));
  res.client_plus_lines = cp.length;
  res.hj_plus = sum(Float64Array.from(hp, (r) => r.v));
  res.hj_plus_lines = hp.length;
  return res;
}

/* ------------------------------------------------------------------ key builders */

/** Item Number without the '<Client Code>-' prefix (e.g. MASKRE-1000191550 -> 1000191550). */
function hjItem(t) {
  const item = S(col(t, 'Item Number'));
  const code = S(col(t, 'Client Code'));
  return item.map((i, k) => (code[k] && i.startsWith(`${code[k]}-`) ? i.slice(code[k].length + 1) : i));
}
const sapRows = (t) => where(t, S(col(t, 'Plant')).map((p) => p !== '')); // drops subtotal / grand-total rows
function sapPlantMaterial(t) {
  const p = S(col(t, 'Plant'));
  const l = LOC(col(t, 'St Location'));
  const m = S(col(t, 'Material'));
  return p.map((x, i) => `${x}-${l[i]}${m[i].replace(/^W/, '')}`);
}
function soLi(so, li) {
  const a = S(so);
  const b = S(li);
  return a.map((x, i) => (x !== '' && b[i] !== '' ? `${x}-${b[i]}` : ''));
}
const plantFilter = (t, re) => where(t, S(col(t, 'Plant')).map((p) => re.test(p)));
const join = (...arrs) => arrs[0].map((_, i) => arrs.map((a) => a[i]).join(''));

/* ------------------------------------------------------------------ clients (row order = the weekly report layout) */

const CLIENTS = [
  { rid: 'EGF_WOVEN', site: 'EGF', customer: 'HGK Woven FB', file: 'EGF HIRWVN FB', client: 'AX_WOVEN', korber: ['HIES'], label: 'AX' },
  { rid: 'EGF_KNIT', site: 'EGF', customer: 'HGK Knit FB', file: 'EGF HIDFB FB', client: 'AX_KNIT', korber: ['HIES'], label: 'AX' },
  { rid: 'KFC_MKRE', site: 'KFC', customer: 'MAS Activewear', file: 'KFC MKRE FB', client: 'SAP_KFC_FAB', korber: ['MASKRE'], label: 'SAP' },
  { rid: 'PFC_MASAC', site: 'PFC', customer: 'MAS Intimo FB', file: 'PFC MASAC FB', client: 'SAP_INTIMO', korber: ['MASA'], label: 'SAP' },
  { rid: 'PFC_MASK', site: 'PFC', customer: 'MAS Activewear', file: 'PFC MASK FB', client: 'SAP_PFC_FAB', korber: ['MASK'], label: 'SAP' },
  { rid: 'PFC_MASKTR', site: 'PFC', customer: 'MAS Activewear', file: 'PFC MASKTR TR', client: 'SAP_TRIMS', korber: ['MASKTR', 'MKOO'], label: 'SAP' },
  { rid: 'OFC_LA', site: 'OFC', customer: 'Linea Aqua FG', file: 'OFC LA FG', client: 'SAP_LA', korber: ['LA'], label: 'SAP' },
  { rid: 'PFC_MFI', site: 'PFC', customer: 'Tube (MFI)', file: 'KFC MFIFT FG', client: 'SAP_MFI', korber: ['LIFT'], label: 'SAP' },
  { rid: 'PFC_AMANTE', site: 'PFC', customer: 'AMANTE', file: 'PFC AMANT FG', client: 'IFS_AMANTE', korber: ['AMANTE'], label: 'IFS' },
  { rid: 'PFC_OMEGA', site: 'PFC', customer: 'OMEGA Line', file: 'PFC OMEGA FB', client: 'SAP_OMEGA', korber: ['OMEGA'], label: 'SAP' },
];
const INTIMO = { rid: 'OFC_MACTFG', site: 'OFC', customer: 'Linea Intimo FG', file: 'OFC MACTFG FG', client: 'SAP_MACTFG', korber: ['MACTFG'], label: 'SAP' };

function build(cfg, cl, hj, tol) {
  const res = newResult(cfg);
  if (!cl || !hj) {
    res.status = !cl && !hj ? 'both_missing' : !cl ? 'client_missing' : 'korber_missing';
    return res;
  }
  const { rid, label: L } = cfg;
  cl = { ...cl, label: `${CLIENT_TYPES[cfg.client]} report` };
  hj = { ...hj, label: `Korber ${cfg.korber.join(' / ')} report` };
  let t;

  if (rid === 'EGF_WOVEN' || rid === 'EGF_KNIT') {
    const prefix = rid === 'EGF_WOVEN' ? 'HIRWVN' : 'HIDFB';
    const plant = S(col(hj, 'Plant'));
    const itype = S(col(hj, 'Inventory Type'));
    const h = where(hj, plant.map((p, i) => p.startsWith(prefix) && itype[i] === 'FB'));
    const fix = loadItemFix();
    const item = hjItem(h).map((x) => fix.get(x) ?? x);
    const q = N(col(cl, 'Physical inventory'));
    const unit = S(col(cl, 'Unit')).map((u) => u.toUpperCase());
    const yd = q.map((v, i) => (unit[i] === 'YDS' ? v : v * M_TO_YD));
    t = compare(item, N(col(h, 'Actual Qty')), S(col(cl, 'Item number')), yd, tol, L);
    const nConv = unit.filter((u) => u !== 'YDS').length;
    if (nConv) res.notes.push(`${nConv} AX rows converted from metres (or other units) to yards.`);
  } else if (rid === 'KFC_MKRE' || rid === 'PFC_MASK' || rid === 'PFC_MASAC') {
    const re = rid === 'KFC_MKRE' ? /^(C05|C06|H05)\d-/ : /^[CH]0\d\d-/;
    const h = plantFilter(hj, re);
    const dropped = hj.n - h.n;
    if (dropped)
      res.notes.push(
        `${dropped} Korber rows outside SAP plants excluded (${fmt2(sum(N(col(hj, 'Actual Qty'))) - sum(N(col(h, 'Actual Qty'))))} qty, e.g. write-off / customer sites).`
      );
    const c = sapRows(cl);
    t = compare(join(S(col(h, 'Plant')), hjItem(h)), N(col(h, 'Actual Qty')), sapPlantMaterial(c), N(col(c, 'Total stock')), tol, L);
  } else if (rid === 'PFC_MASKTR') {
    const h = plantFilter(hj, /^C0\d\d-[A-Z0-9]{4}$/); // drops C050-REPLACEMENT and named plants
    const dropped = hj.n - h.n;
    if (dropped) res.notes.push(`${dropped} Korber rows outside C0 plants excluded (incl. C050-REPLACEMENT, customer sites).`);
    const size = S(col(h, 'Size')).map((s) => (s === 'TBC' ? '' : s));
    const c = sapRows(cl);
    t = compare(join(S(col(h, 'Plant')), hjItem(h), size), N(col(h, 'Actual Qty')), join(sapPlantMaterial(c), S(col(c, 'Size/Grid'))), N(col(c, 'Total stock')), tol, L);
  } else if (rid === 'OFC_LA' || rid === 'PFC_MFI') {
    const h = rid === 'OFC_LA' ? where(hj, S(col(hj, 'Inventory Type')).map((x) => x === 'FG')) : hj;
    const c = sapRows(cl);
    const qty = rid === 'PFC_MFI' ? col(c, 'Sales order UR Stock', 'Total stock') : col(c, 'Total stock');
    const hq = N(col(h, 'Actual Qty'));
    t = compare(soLi(col(h, 'Client So'), col(h, 'Client So Line')), hq, soLi(col(c, 'SO'), col(c, 'LI')), N(qty), tol, L);
    const neg = hq.filter((v) => v < 0).length;
    if (neg) res.notes.push(`${neg} Korber rows have negative quantity.`);
  } else if (rid === 'PFC_AMANTE') {
    const item = hjItem(hj);
    const nongtin = [...new Set(item.filter((x) => !/^\d{8,14}$/.test(x)))].sort(byText);
    if (nongtin.length)
      res.notes.push(`${nongtin.length} Korber items are not GTIN barcodes (e.g. ${nongtin.slice(0, 4).join(', ')}) - they can never match IFS and show as HJ+.`);
    t = compare(item, N(col(hj, 'Actual Qty')), S(col(cl, 'GTIN')), N(col(cl, 'On Hand Qty (Sum)')), tol, L);
  } else if (rid === 'PFC_OMEGA') {
    // one row per fabric roll: Korber Pallet = SAP WM Storage Unit, compared on the full 20-digit number
    // (the manual Excel used VALUE(), which keeps 15 digits and lumps different rolls together)
    const pallet = S(col(hj, 'Pallet'));
    t = compare(pallet, N(col(hj, 'Actual Qty')), S(col(cl, 'Storage Unit')), N(col(cl, 'Total Stock')), tol, L);
    const odd = [...new Set(pallet.filter((p) => p !== '' && !/^\d{20}$/.test(p)))].sort(byText);
    if (odd.length)
      res.notes.push(`${odd.length} Korber pallets are not 20-digit SAP storage units (e.g. ${odd.slice(0, 3).join(', ')}) - they can never match SAP and show as HJ+.`);
    const units = counts(S(col(cl, 'Base Unit of Measure')));
    if (units.length > 1)
      res.notes.push(`SAP units: ${units.map(([u, n]) => `${u || 'blank'} ${fmt0(n)} rolls`).join(', ')} - compared roll by roll as quantities.`);
  } else if (rid === 'OFC_MACTFG') {
    const c = sapRows(cl);
    t = compare(soLi(col(hj, 'Client So'), col(hj, 'Client So Line')), N(col(hj, 'Actual Qty')), soLi(col(c, 'SO'), col(c, 'LI')), N(col(c, 'Total stock')), tol, L);
    fill(res, t);
    mactfgMapping(res);
    return res;
  } else throw new Error(rid);
  return fill(res, t);
}

/** Shipping SO-line -> production SO-line mapping; lines whose common SO-line nets to zero are 'TALLIED SO LINE'. */
function mactfgMapping(res) {
  const t = res.table;
  const mp = loadSoLiMapping();
  for (const r of t) r.common = mp.get(r.code) ?? r.code;
  const keys = [];
  const cl = [];
  const hj = [];
  for (const r of t)
    if (r.st !== 'No Issue') {
      keys.push(r.common);
      cl.push(r.cl);
      hj.push(r.hj);
    }
  const wc = groupSum(keys, cl);
  const wh = groupSum(keys, hj);
  const tallied = new Set([...wc.keys()].filter((k) => Math.abs(wc.get(k) - wh.get(k)) <= 1e-6));
  for (const r of t) r.remark = tallied.has(r.common) ? 'TALLIED SO LINE' : '';
  const tl = t.filter((r) => r.remark === 'TALLIED SO LINE');
  const row2 = [res.client_plus, res.client_plus_lines, res.hj_plus, res.hj_plus_lines];
  const tcl = tl.filter((r) => r.cl > 0);
  const thj = tl.filter((r) => r.hj > 0);
  const row3 = [sum(Float64Array.from(tcl, (r) => r.cl)), tcl.length, sum(Float64Array.from(thj, (r) => r.hj)), thj.length];
  const row4 = row2.map((a, i) => a - row3[i]);
  res.extra_rows = [
    ['Without SO-LINE mapping', ...row2],
    ['Tallied SO-LINEs', ...row3],
    ['Actual Variance with SO-LINE Mapping', ...row4],
  ];
  if (!mp.size) res.notes.push('SO-LI mapping list is empty - upload it so shipping/production lines can be tallied.');
}

/* ------------------------------------------------------------------ one run */

/**
 * files: [{ name, kind: 'client'|'korber', type, table, digest }]. Returns { results, intimo, warnings }.
 * progress(rid, 'start'|'done', result) lets the page light up each client; it may return a promise (a short pause).
 */
async function run(files, tol = DEFAULT_TOL, progress) {
  const warns = [];
  const seen = new Map();
  const clBy = new Map();
  const kbBy = new Map();
  for (const f of files.filter((x) => x.kind === 'client')) {
    if (!f.type) {
      warns.push(`Client file '${f.name}' was not recognised and is ignored.`);
      continue;
    }
    if (seen.has(f.digest)) {
      warns.push(`'${f.name}' is an exact copy of '${seen.get(f.digest)}' - used once.`);
      continue;
    }
    seen.set(f.digest, f.name);
    if (clBy.has(f.type)) {
      warns.push(`Two files detected as ${CLIENT_TYPES[f.type]} - '${f.name}' appended to the first.`);
      clBy.set(f.type, concat([clBy.get(f.type), f.table]));
    } else clBy.set(f.type, f.table);
  }
  for (const f of files.filter((x) => x.kind === 'korber')) {
    if (!f.type) {
      warns.push(`Korber file '${f.name}' has no Client Code column and is ignored.`);
      continue;
    }
    if (seen.has(f.digest)) {
      warns.push(`'${f.name}' is an exact copy of '${seen.get(f.digest)}' - used once.`);
      continue;
    }
    seen.set(f.digest, f.name);
    kbBy.set(f.type, kbBy.has(f.type) ? concat([kbBy.get(f.type), f.table]) : f.table);
  }

  const korberFor = (cfg) => {
    const parts = cfg.korber.filter((c) => kbBy.has(c)).map((c) => kbBy.get(c));
    const missing = cfg.korber.filter((c) => !kbBy.has(c));
    if (missing.length && parts.length)
      warns.push(`${cfg.site} ${cfg.customer}: Korber report(s) ${missing.join(', ')} not uploaded - variance uses the others only.`);
    return parts.length ? concat(parts) : null;
  };

  const one = async (cfg) => {
    if (progress) await progress(cfg.rid, 'start', null);
    await new Promise((r) => setImmediate(r)); // keeps the portal answering other users between clients
    const r = build(cfg, clBy.get(cfg.client) || null, korberFor(cfg), tol);
    if (progress) await progress(cfg.rid, 'done', r);
    return r;
  };

  const results = [];
  for (const cfg of CLIENTS) results.push(await one(cfg));
  const intimo = await one(INTIMO);
  return { results, intimo, warnings: warns };
}

/** Variance table as the screen / Excel show it: [columns, rows]. */
function tableColumns(r) {
  const cols = ['Unique Code', 'HJ', r.client_label, 'Variance', 'Status'];
  const intimo = r.table?.length && r.table[0].common !== undefined;
  return intimo ? [...cols, 'Common SO-Line', 'Remark'] : cols;
}
function tableRows(r) {
  const intimo = r.table?.length && r.table[0].common !== undefined;
  return (r.table || []).map((x) => (intimo ? [x.code, x.hj, x.cl, x.v, x.st, x.common, x.remark] : [x.code, x.hj, x.cl, x.v, x.st]));
}

module.exports = {
  DEFAULT_TOL, CLIENT_TYPES, KORBER_CODES, CLIENTS, INTIMO,
  detectClient, detectKorber, run, variance, varianceLines, tableColumns, tableRows,
  loadSoLiMapping, saveSoLiMapping, ensureMaster,
};

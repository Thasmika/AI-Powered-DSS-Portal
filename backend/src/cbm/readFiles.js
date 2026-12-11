/**
 * Module 1.1 - reads the daily input files of the CBM Utilization Report.
 *
 *  readCbmReport(buffer, name)   one "Client_Temperature-Wise_CBM_Report-3PL" file
 *      columns: Site | Client Code | 2-8 Cbm | Below 25 Cbm | Tnc Cbm | Total | Snapshot Create Date
 *      Each file holds one site; the Site column (not the file name) says which one.
 *
 *  readCommitments(buffer, name) the "Minimum Billable Commitment" workbook
 *      sheet "DSS sheet" (or the first sheet with a "Client Code" column):
 *      Site | Client Code | Client Name | Below 25C | Ambient | 2C-8C
 *      A client listed twice for the same site keeps its first row.
 */
const XLSX = require('xlsx');

/** Site code in the CBM report -> where its figures go. Order = order shown to the user. */
const SITES = [
  { code: 'NUGE', key: 'PFC', name: 'Peliyagoda DC (NUGE)' },
  { code: 'ESKD', key: 'KFC', name: 'Kandana DC (ESKD)' },
  { code: 'LPPL', key: 'OFC', name: 'Orugodawatta DC (LPPL)' },
  { code: 'EGDC', key: 'EGF', name: 'Expo Global Freeport (EGDC)' },
  { code: 'LPSP', key: 'LPSP', name: 'SPAR WH (LPSP)' },
  { code: 'INMM01', key: 'INDIA', name: 'India Bhiwandi Warehouse (INMM01)' },
  { code: 'MYBR', key: 'MY_BR', name: 'Malaysia Bukit Raja Warehouse (MYBR)' },
  { code: 'MYJB', key: 'MY_JB', name: 'Malaysia Johor Bahru Warehouse (MYJB)' },
  { code: 'IDBTH', key: 'ID_BATAM', name: 'Indonesia Batam Warehouse (IDBTH)' },
];
const SITE_BY_CODE = Object.fromEntries(SITES.map((s) => [s.code, s]));

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const code = (s) => String(s ?? '').trim().toUpperCase();
const num = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const t = String(v ?? '').replace(/,/g, '').trim();
  return t !== '' && !isNaN(+t) ? +t : 0;
};
/** A number, or null when the cell is empty / text such as "578 per day". */
const numOrNull = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v ?? '').replace(/,/g, '').trim();
  return t !== '' && !isNaN(+t) ? +t : null;
};

function openWorkbook(buffer) {
  try {
    return XLSX.read(buffer, { type: 'buffer', cellDates: true, cellFormula: false, cellHTML: false });
  } catch {
    throw new Error('This file could not be opened as an Excel workbook.');
  }
}

/** "30/11/2026", an Excel date or a Date -> "2026-11-30" (null when it cannot be read). */
function isoDate(v) {
  if (v instanceof Date && !isNaN(v)) {
    // SheetJS gives local midnight; read the local calendar date.
    const p = (n) => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = XLSX.SSF.parse_date_code(v);
    if (d) return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
  }
  const m = String(v ?? '').trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const iso = String(v ?? '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

/** Finds the header row (the one with all `labels`) and returns the column index of each label. */
function findHeader(rows, labels, maxScan = 15) {
  for (let r = 0; r < Math.min(rows.length, maxScan); r++) {
    const cells = (rows[r] || []).map(norm);
    const cols = labels.map((l) => cells.findIndex((c) => c === l || c.startsWith(l)));
    if (cols.every((c) => c >= 0)) return { row: r, cols };
  }
  return null;
}

function readCbmReport(buffer, fileName = '') {
  const wb = openWorkbook(buffer);
  for (const sheetName of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '', raw: true });
    const h = findHeader(rows, ['site', 'client code', '2-8 cbm', 'below 25 cbm', 'tnc cbm', 'total']);
    if (!h) continue;
    const [cSite, cCode, c28, cB25, cTnc, cTotal] = h.cols;
    const cDate = (rows[h.row] || []).map(norm).findIndex((c) => c.startsWith('snapshot'));
    const clients = [];
    const siteCodes = new Set();
    const dates = new Set();
    for (const r of rows.slice(h.row + 1)) {
      const site = code(r[cSite]);
      const client = code(r[cCode]);
      if (!site || !client) continue;
      siteCodes.add(site);
      if (cDate >= 0) {
        const d = isoDate(r[cDate]);
        if (d) dates.add(d);
      }
      clients.push({ code: client, c28: num(r[c28]), b25: num(r[cB25]), tnc: num(r[cTnc]), total: num(r[cTotal]) });
    }
    if (!clients.length) throw new Error(`${fileName || 'This file'} has the CBM report columns but no client rows.`);
    if (siteCodes.size > 1) throw new Error(`${fileName || 'This file'} has more than one site (${[...siteCodes].join(', ')}). Each CBM report must be for one site.`);
    const siteCode = [...siteCodes][0];
    const site = SITE_BY_CODE[siteCode];
    if (!site) {
      throw new Error(`${fileName || 'This file'} is for site "${siteCode}", which is not one of the 9 sites (${SITES.map((s) => s.code).join(', ')}).`);
    }
    const sorted = [...dates].sort();
    return {
      fileName,
      site: siteCode,
      siteName: site.name,
      date: sorted[sorted.length - 1] || null,
      dates: sorted,
      clients,
      total: clients.reduce((t, c) => t + c.total, 0),
    };
  }
  throw new Error(
    `${fileName || 'This file'} is not a Client Temperature-Wise CBM Report. It needs the columns Site, Client Code, 2-8 Cbm, Below 25 Cbm, Tnc Cbm and Total.`
  );
}

function readCommitments(buffer, fileName = '') {
  const wb = openWorkbook(buffer);
  const names = [...wb.SheetNames].sort((a, b) => (norm(a) === 'dss sheet' ? -1 : norm(b) === 'dss sheet' ? 1 : 0));
  for (const sheetName of names) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '', raw: true });
    const h = findHeader(rows, ['site', 'client code']);
    if (!h) continue;
    // The zone headers (Below 25 / Ambient / 2-8) are on the header row or the row under it.
    const zoneCol = (test) => {
      for (const r of [h.row, h.row + 1]) {
        const i = (rows[r] || []).findIndex((c) => test(norm(c)));
        if (i >= 0) return i;
      }
      return -1;
    };
    const cB25 = zoneCol((c) => c.startsWith('below 25'));
    const cAmb = zoneCol((c) => c.startsWith('ambient'));
    const c28 = zoneCol((c) => /^2\s*c?\s*-\s*8/.test(c));
    if (cB25 < 0 || cAmb < 0 || c28 < 0) continue;
    const [cSite, cCode] = h.cols;
    const cName = (rows[h.row] || []).map(norm).findIndex((c) => c.startsWith('client name'));
    const seen = new Map();
    const duplicates = [];
    for (const r of rows.slice(h.row + 1)) {
      const site = code(r[cSite]);
      const client = code(r[cCode]);
      if (!site || !client || norm(r[cSite]) === 'site') continue;
      const key = `${site}|${client}`;
      if (seen.has(key)) {
        duplicates.push(`${site} ${client}`);
        continue;
      }
      seen.set(key, {
        site,
        code: client,
        client: cName >= 0 ? String(r[cName] ?? '').trim() : '',
        below25: numOrNull(r[cB25]),
        ambient: numOrNull(r[cAmb]),
        cold: numOrNull(r[c28]),
      });
    }
    const list = [...seen.values()];
    if (!list.length) continue;
    const warnings = duplicates.length ? [`Listed more than once, so only the first row was used: ${duplicates.join(', ')}.`] : [];
    return { fileName, sheetName, rows: list, warnings };
  }
  throw new Error(
    `${fileName || 'This file'} is not a Minimum Billable Commitment sheet. It needs a sheet (e.g. "DSS sheet") with Site, Client Code, Below 25C, Ambient and 2C-8C columns.`
  );
}

module.exports = { SITES, SITE_BY_CODE, readCbmReport, readCommitments, isoDate };

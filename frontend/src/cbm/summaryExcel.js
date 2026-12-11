/**
 * Module 1.1 - the daily Summary sheet as an Excel file, laid out like the hand-made "Summary.xlsx":
 * site table (System Figure / Actual CBM / Occupied CBM with Min bill Commit), Cold Room, Overseas,
 * Cold Room client table, HOLD CBM, REIMA OY, EGF_CW, the client tables of EGF_CW and each overseas
 * warehouse, and the Below 25 table. Labels stay in column A, so the file can also be uploaded
 * through "Upload Summary" (backend/src/parseSummary.js reads it).
 * A second sheet lists every client with its CBM, minimum and the CBM used.
 */
import ExcelJS from 'exceljs';

const NUM = '#,##0.00';
const BRAND = 'FFF57C00';
const SOFT = 'FFFFF6EB';
const LINE = 'FFFFD8A8';
const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const border = { top: { style: 'thin', color: { argb: LINE } }, bottom: { style: 'thin', color: { argb: LINE } }, left: { style: 'thin', color: { argb: LINE } }, right: { style: 'thin', color: { argb: LINE } } };

export async function buildSummaryExcel(summary) {
  const s = summary;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'DSS Portal';
  const ws = wb.addWorksheet('Summary', { views: [{ state: 'frozen', ySplit: 0 }] });
  ws.columns = [30, 34, 16, 18, 16, 3, 22, 14, 3, 22, 14, 3, 22, 14, 3, 22, 14, 3, 24, 14, 3, 24, 14].map((width) => ({ width }));

  const put = (r, c, v, { bold, num, head, fmt } = {}) => {
    const cell = ws.getCell(r, c);
    cell.value = v ?? null;
    if (bold || head) cell.font = { bold: true, color: head ? { argb: 'FF7A3A00' } : undefined };
    if (head) {
      cell.fill = fill(SOFT);
      cell.border = border;
      cell.alignment = { wrapText: true, vertical: 'middle' };
    }
    if (num || typeof v === 'number') cell.numFmt = fmt || NUM;
    return cell;
  };
  const headRow = (r, c, labels) => labels.forEach((l, i) => put(r, c + i, l, { head: true }));

  /* ---- title ---- */
  put(1, 1, 'Summary', { bold: true }).font = { bold: true, size: 14, color: { argb: BRAND } };
  put(1, 2, `Snapshot ${s.date || ''} · ${s.files.length} CBM reports · minimums: ${s.commitments?.fileName || '-'}`);

  /* ---- KFC excluded client(s) ---- */
  let r = 2;
  for (const k of s.kfcExcluded) {
    put(r, 1, 'KFC CBM');
    put(r, 2, k.name || k.code);
    put(r, 3, k.cbm);
    r++;
  }

  /* ---- site table ---- */
  r = Math.max(r + 1, 4);
  headRow(r, 2, ['System Figure', 'Actual CBM', 'Occupied CBM with Min bill Commit', 'Difference']);
  put(r, 7, 'Before KFC capacity cap', { head: true });
  ws.getRow(r).height = 32;
  r++;
  for (const row of s.sites) {
    put(r, 1, row.label, { bold: true });
    put(r, 2, row.system);
    put(r, 3, row.actual);
    put(r, 4, row.commit);
    put(r, 5, row.commit - row.actual);
    if (row.uncapped != null && row.uncapped !== row.commit) put(r, 7, row.uncapped);
    r++;
  }
  for (const i of s.info) {
    put(r, 1, i.label);
    put(r, 2, i.code);
    put(r, 3, i.cbm);
    r++;
  }
  put(r, 1, 'Cold Room', { bold: true });
  put(r, 3, s.cold.actual);
  put(r, 4, s.cold.commit);
  r += 2;

  /* ---- overseas ---- */
  put(r, 1, 'Overseas', { bold: true });
  r++;
  for (const o of s.overseas) {
    put(r, 1, o.label);
    put(r, 2, o.cbm);
    r++;
  }
  r++;

  /* ---- Cold Room client table ---- */
  headRow(r, 1, ['Cold Room', 'Client', 'Actual CBM', 'Commitment', 'CBM']);
  r++;
  for (const c of s.cold.rows) {
    put(r, 1, c.code);
    put(r, 2, c.name);
    put(r, 3, c.actual);
    put(r, 4, c.min);
    put(r, 5, c.cbm);
    r++;
  }
  put(r, 1, 'HOLD CBM');
  put(r, 3, s.holdCbm, { num: true, fmt: '#,##0.000' });
  r++;
  for (const e of s.egfExcluded) {
    put(r, 1, e.code === 'REIFG' ? 'REIMA OY' : e.name || e.code);
    put(r, 2, e.code);
    put(r, 3, e.cbm);
    r++;
  }
  put(r, 1, 'EGF_CW', { bold: true });
  put(r, 2, s.egfCw.total);
  r += 2;

  /* ---- client tables: EGF_CW (A:B) and each overseas warehouse side by side ---- */
  const tables = [{ title: 'Client Code (EGF_CW)', col: 1, rows: s.egfCw.clients.map((c) => ({ code: c.code, cbm: c.cbm })) }];
  s.overseas.forEach((o, i) => tables.push({ title: o.table, col: 7 + i * 3, rows: o.clients }));
  const top = r;
  let bottom = r;
  for (const t of tables) {
    headRow(top, t.col, [t.title, 'CBM']);
    let rr = top + 1;
    for (const c of t.rows) {
      put(rr, t.col, c.code);
      put(rr, t.col + 1, c.cbm);
      rr++;
    }
    put(rr, t.col, 'Total', { bold: true });
    put(rr, t.col + 1, t.rows.reduce((a, c) => a + (Number(c.cbm) || 0), 0), { bold: true });
    bottom = Math.max(bottom, rr);
  }
  ws.getRow(top).height = 32;
  r = bottom + 2;

  /* ---- Below 25 table ---- */
  put(r, 1, 'Orugodawatta Below 25', { bold: true });
  r++;
  headRow(r, 1, ['Client Code Below 25', 'Inventory CBM', 'Min.billable Com cbm', 'CBM']);
  r++;
  for (const b of s.below25.rows) {
    put(r, 1, b.code);
    put(r, 2, b.inventory);
    put(r, 3, b.min);
    put(r, 4, b.cbm);
    r++;
  }
  put(r, 1, 'Total', { bold: true });
  put(r, 2, s.below25.total.inventory, { bold: true });
  put(r, 3, s.below25.total.min, { bold: true });
  put(r, 4, s.below25.total.cbm, { bold: true });
  r++;
  // Column A stays empty on this line: it is the figure the report uses.
  put(r, 2, s.below25.excl.inventory, { bold: true });
  put(r, 4, s.below25.excl.cbm, { bold: true });
  put(r, 5, `excluding ${s.below25.excluded.join(' & ')}`).font = { italic: true, color: { argb: 'FF6B6560' } };

  /* ---- second sheet: every client ---- */
  const cs = wb.addWorksheet('Client detail');
  cs.columns = [10, 14, 44, 16, 16, 16].map((width) => ({ width }));
  ['Site', 'Client Code', 'Client Name', 'Total CBM', 'Min. Commitment CBM', 'CBM used'].forEach((h, i) => {
    const c = cs.getCell(1, i + 1);
    c.value = h;
    c.font = { bold: true };
    c.fill = fill(SOFT);
    c.border = border;
  });
  let cr = 2;
  for (const [site, rows] of Object.entries(s.detail || {})) {
    for (const d of rows) {
      cs.getRow(cr).values = [site, d.code, d.name || '', d.total, d.min || null, d.utilized];
      [4, 5, 6].forEach((c) => (cs.getCell(cr, c).numFmt = NUM));
      cr++;
    }
  }
  cs.views = [{ state: 'frozen', ySplit: 1 }];

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export const summaryFileName = (summary) => `Summary ${summary.date || ''}.xlsx`.replace(/\s+\./, '.');

/**
 * Module 1.4 - the Excel report, built in the browser (like the other modules) from the data /api/recon gives:
 *   Summary  the two weekly report tables (main + Intimo), orange headers, peach cells
 *   Notes    notes per report and general warnings
 *   one sheet per client with every compared line, ready for root-cause entry
 */
import ExcelJS from 'exceljs';
import { saveBlob } from '../api.js';

const ORANGE = 'FFED7D31';
const PEACH = 'FFFCE4D6';
const NUM = '#,##0;-#,##0;"-"';
const border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
const font = (extra = {}) => ({ name: 'Calibri', size: 10, ...extra });
const HDR = { font: font({ bold: true, color: { argb: 'FFFFFFFF' } }), fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: ORANGE } }, alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }, border };
const cellStyle = (bold, isNum) => ({
  font: font({ bold }),
  fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: PEACH } },
  alignment: { vertical: 'middle', ...(isNum ? { horizontal: 'right' } : {}) },
  border,
  ...(isNum ? { numFmt: NUM } : {}),
});
const VALUE_KEYS = ['client_qty', 'client_lines', 'hj_qty', 'hj_lines', 'client_plus', 'client_plus_lines', 'hj_plus', 'hj_plus_lines', 'prev_qty', 'prev_lines', 'cur_qty', 'cur_lines'];
const round3 = (v) => Math.round(v * 1000) / 1000;

function style(cell, s) {
  Object.assign(cell, { style: { ...s } });
}

/** One summary table starting at row r0 (1-based). Returns the next free row. */
function table(ws, r0, heading, lead, data, leadKeys, meta, remarks, boldLast) {
  ws.getCell(r0, 1).value = heading;
  ws.getCell(r0, 1).font = { name: 'Calibri', size: 12, bold: true };
  const n = lead.length;
  const [h1, h2, h3] = [r0 + 2, r0 + 3, r0 + 4];
  const merge = (r1, c1, r2, c2, text) => {
    if (r1 !== r2 || c1 !== c2) ws.mergeCells(r1, c1, r2, c2);
    ws.getCell(r1, c1).value = text;
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) style(ws.getCell(r, c), HDR);
  };
  lead.forEach((l, i) => merge(h1, i + 1, h3, i + 1, l));
  merge(h1, n + 1, h1, n + 8, `Inventory on Report Generation Date: ${meta.report_date_label}`);
  ["Client's System Inventory", 'Korber Inventory', 'Client System +', 'Korber +'].forEach((g, j) => merge(h2, n + 1 + 2 * j, h2, n + 2 + 2 * j, g));
  merge(h1, n + 9, h2, n + 10, `Stock Variance on Week ${meta.prev_week}- ${meta.year_prev}`);
  merge(h1, n + 11, h2, n + 12, `Stock Variance on Week ${meta.week}- ${meta.year}`);
  merge(h1, n + 13, h3, n + 13, 'Remarks');
  for (let k = 0; k < 6; k++) {
    merge(h3, n + 1 + 2 * k, h3, n + 1 + 2 * k, 'Quantity');
    merge(h3, n + 2 + 2 * k, h3, n + 2 + 2 * k, 'Lines');
  }
  data.forEach((d, ri) => {
    const rr = h3 + 1 + ri;
    const bold = boldLast && ri === data.length - 1;
    leadKeys.forEach((k, i) => {
      const c = ws.getCell(rr, i + 1);
      c.value = d[k] ?? '';
      style(c, cellStyle(bold, false));
    });
    VALUE_KEYS.forEach((k, j) => {
      const c = ws.getCell(rr, n + 1 + j);
      const v = d[k];
      if (typeof v === 'number') {
        c.value = round3(v);
        style(c, cellStyle(bold, true));
      } else {
        c.value = v ?? null;
        style(c, cellStyle(bold, false));
      }
    });
    const key = d.rid || d.category;
    const c = ws.getCell(rr, n + 13);
    c.value = remarks[key] ?? d.remark ?? '';
    style(c, cellStyle(bold, false));
  });
  return h3 + 1 + data.length;
}

export async function downloadReconExcel(x) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'DSS Portal';
  const { meta, remarks = {} } = x;

  const ws = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
  const end = table(ws, 1, `Weekly Inventory Reconciliation Report ${meta.year}`, ['Site', 'Customer Name'], x.rows, ['site', 'customer'], meta, remarks, false);
  table(ws, end + 2, `Weekly Inventory Reconciliation Report ${meta.year} - Intimo`, ['Category', 'Site', 'Customer Name'], x.irows, ['category', 'site', 'customer'], meta, remarks, true);
  ws.getColumn(1).width = 9;
  ws.getColumn(2).width = 18;
  ws.getColumn(3).width = 16;
  for (let c = 4; c <= 15; c++) ws.getColumn(c).width = 11;
  ws.getColumn(16).width = 28;

  const notes = wb.addWorksheet('Notes');
  notes.columns = [
    { header: 'Report', key: 'r', width: 38 },
    { header: 'Note', key: 'n', width: 120 },
  ];
  notes.getRow(1).font = { bold: true };
  for (const [r, n] of x.notes.length ? x.notes : [['', 'No notes']]) notes.addRow({ r, n });

  const extra = ['Root Cause Category', 'Root Cause', 'Corrective Action', 'Preventive Action', 'Responsible Person', 'Due Date'];
  for (const s of x.sheets) {
    const sh = wb.addWorksheet(s.name, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
    const cols = [...s.columns, ...extra];
    sh.addRow(cols);
    for (const r of s.rows) sh.addRow([...r, ...extra.map(() => '')]);
    sh.getRow(1).eachCell((c) => style(c, HDR));
    sh.autoFilter = { from: { row: 1, column: 1 }, to: { row: s.rows.length + 1, column: cols.length } };
    sh.getColumn(1).width = 26;
    for (let c = 2; c <= 4; c++) {
      sh.getColumn(c).width = 13;
      sh.getColumn(c).numFmt = '#,##0.000';
    }
    for (let c = 5; c <= cols.length; c++) sh.getColumn(c).width = 16;
  }

  const buf = await wb.xlsx.writeBuffer();
  saveBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), x.fileName);
}

// Module 1.3: the month's report as an .xlsx laid out like the original Excel sheet (made in the browser).
import ExcelJS from 'exceljs';
import OTR from './shared.js';

const { SECTIONS, calc, reportDateLabel, introText } = OTR;

const YELLOW = 'FFFFC000';
const GREY = 'FFD9D9D9';
const BORDER = { style: 'thin', color: { argb: 'FF808080' } };
const ALL = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER };

export function buildWorkbook(month) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(reportDateLabel(month.reportDate).replace(/-/g, '.'), {
    views: [{ showGridLines: false }],
  });
  const n = month.sites.length;
  ws.getColumn(1).width = 44;
  for (let i = 0; i < n; i++) ws.getColumn(i + 2).width = 18;
  ws.properties.defaultRowHeight = 16;
  const font = { name: 'Calibri', size: 11 };

  ws.addRow(['Dear All,']).font = font;
  ws.addRow([]);
  ws.addRow([introText(month)]).font = font;
  ws.addRow([]);
  ws.addRow(['OT Recovery, Claim & Demurrage Report']).font = { ...font, bold: true };
  const people = ws.addRow(['', ...month.sites.map(s => s.person || '')]);
  people.font = font;

  const calcs = Object.fromEntries(month.sites.map(s => [s.code, calc(month.entries[s.code])]));

  SECTIONS.forEach((section, si) => {
    if (si > 0) ws.addRow([]);
    const head = ws.addRow([section.title || reportDateLabel(month.reportDate), ...month.sites.map(s => s.code)]);
    head.eachCell(c => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: YELLOW } };
      c.font = { ...font, bold: true };
      c.alignment = { horizontal: 'center' };
      c.border = ALL;
    });
    for (const row of section.rows) {
      if (row.spacer) {
        const r = ws.addRow(['', ...month.sites.map(() => '')]);
        r.eachCell({ includeEmpty: true }, c => { c.border = ALL; });
        continue;
      }
      const values = month.sites.map(s => {
        const e = month.entries[s.code] || {};
        const k = calcs[s.code];
        if (row.kind === 'auto') {
          if (row.key === 'breakdown_total' && k.breakdown_total == null) return null;
          return k[row.key];
        }
        if (row.key === 'revenue' && e.revenue == null && e.revenue_note) return e.revenue_note;
        const v = e[row.key];
        if (row.numeric && v != null && /^[\d,.\s]+$/.test(v)) return Number(String(v).replace(/[,\s]/g, ''));
        return v ?? null;
      });
      const r = ws.addRow([row.label, ...values]);
      r.eachCell({ includeEmpty: true }, (c, col) => {
        c.font = font;
        c.border = ALL;
        if (row.kind === 'auto') c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREY } };
        if (col === 1) return;
        if (row.fmt === 'pct') { c.numFmt = '0%'; c.alignment = { horizontal: 'right' }; }
        else if (row.fmt === 'pctdash') { c.numFmt = '0%;-0%;"-"'; c.alignment = { horizontal: 'right' }; }
        else if (row.fmt === 'status') c.alignment = { horizontal: 'center' };
        else if (row.kind === 'num' || row.fmt === 'num' || row.fmt === 'numdash' || row.numeric) {
          c.numFmt = row.fmt === 'numdash' ? '#,##0;-#,##0;"-"' : '#,##0';
          c.alignment = { horizontal: 'right' };
        } else c.alignment = { wrapText: true, vertical: 'top' };
      });
    }
  });
  return wb;
}


/** Excel file for one month: { blob, fileName }. */
export async function monthWorkbook(month) {
  const buf = await buildWorkbook(month).xlsx.writeBuffer();
  const [y, m, d] = month.reportDate.split('-');
  return {
    blob: new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    fileName: `OT Recovery, Claim & Demurrage ${d}.${m}.${y}.xlsx`,
  };
}

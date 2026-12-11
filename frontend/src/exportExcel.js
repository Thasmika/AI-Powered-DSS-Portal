/**
 * Builds the Result Report as a formatted Excel workbook, laid out like the PDF report:
 *   Sri Lanka / India / Malaysia & Indonesia - header, logo, Sellable Space Index, every chart
 *     (as pictures, captured from the screen) and the summary tables as real numbers
 *   Trends, Source Values, Warnings - the data behind the report
 * Report sheets print on A4 landscape, one page wide.
 */
import ExcelJS from 'exceljs';
import html2canvas from 'html2canvas';
import { level, longDate } from './format.js';

const BRAND = 'FFF57C00';
const BRAND_DEEP = 'FFC25E00';
const BRAND_SOFT = 'FFFFF6EB';
const BRAND_LINE = 'FFFFD8A8';
const MUTED = 'FF6B6560';
const TEXT = 'FF1C1917';
const LINE = 'FFEAEAEA';
const LEVEL = {
  ok: { fill: 'FFECFDF3', font: 'FF15803D' },
  warn: { fill: 'FFFFF7E6', font: 'FFB7791F' },
  crit: { fill: 'FFFEF0EF', font: 'FFD92D20' },
};

const NUM = '#,##0.00';
const PCT = '0.0%';
/** Report sheet columns (Excel width units) and their size in pixels. */
const COLS = [30, 12, 16, 16, 16, 16, 16, 16, 16];
const colPx = (w) => Math.floor(w * 7 + 5);
const COL_PX = COLS.map(colPx);
const SHEET_PX = COL_PX.reduce((a, b) => a + b, 0);
const ROW_PX = 20;
const EMU = 9525;
const LAST_COL = COLS.length;

const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const thin = (argb) => ({ style: 'thin', color: { argb } });
const num = (v) => (v == null || Number.isNaN(v) ? null : Number(v));

const SHEET_SETUP = {
  pageSetup: {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.35, right: 0.35, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
  },
  views: [{ showGridLines: false }],
  properties: { defaultRowHeight: 15 },
};

/** Image anchor at x pixels from the left edge, at a 1-based row. */
function anchorAt(x, row) {
  let col = 0;
  let left = x;
  while (col < COL_PX.length - 1 && left >= COL_PX[col]) {
    left -= COL_PX[col];
    col += 1;
  }
  return { nativeCol: col, nativeColOff: Math.round(left * EMU), nativeRow: row - 1, nativeRowOff: 0 };
}

const SCALE = 2;

/** Cuts a rectangle (CSS px, relative to the captured element) out of a canvas as PNG. */
function crop(canvas, x, y, w, h) {
  const c = document.createElement('canvas');
  c.width = Math.round(w * SCALE);
  c.height = Math.round(h * SCALE);
  c.getContext('2d').drawImage(canvas, Math.round(x * SCALE), Math.round(y * SCALE), c.width, c.height, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

async function urlToBase64(url) {
  const blob = await (await fetch(url)).blob();
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsDataURL(blob);
  });
}

/** Writes one report sheet top to bottom. */
class ReportSheet {
  constructor(wb, name) {
    this.wb = wb;
    this.ws = wb.addWorksheet(name, SHEET_SETUP);
    this.ws.columns = COLS.map((width) => ({ width }));
    this.row = 1;
  }

  merged(text, { font = {}, height, fillColor, align = 'left', border } = {}) {
    const ws = this.ws;
    ws.mergeCells(this.row, 1, this.row, LAST_COL);
    const cell = ws.getCell(this.row, 1);
    cell.value = text;
    cell.font = { color: { argb: TEXT }, ...font };
    cell.alignment = { vertical: 'middle', horizontal: align, wrapText: true, indent: fillColor ? 1 : 0 };
    if (fillColor) cell.fill = fill(fillColor);
    if (border) cell.border = border;
    if (height) ws.getRow(this.row).height = height;
    this.row += 1;
    return cell;
  }

  gap(n = 1) {
    this.row += n;
  }

  header({ title, scope, date, logoId }) {
    this.merged('EFL 3PL · SPACE UTILIZATION', { font: { bold: true, size: 9, color: { argb: BRAND } } });
    this.merged(title, { font: { bold: true, size: 18, color: { argb: BRAND_DEEP } }, height: 28 });
    this.merged(`As at ${longDate(date)}`, { font: { size: 11, color: { argb: MUTED } } });
    this.gap();
    const letter = { left: { style: 'thick', color: { argb: BRAND } } };
    this.merged('Dear All,', { fillColor: 'FFFAFAFA', border: letter });
    this.merged(`Please find the EFL 3PL ${scope} - Space Utilization status for your reference.`, { fillColor: 'FFFAFAFA', border: letter });
    for (let c = 1; c <= LAST_COL; c++) this.ws.getCell(this.row, c).border = { top: { style: 'medium', color: { argb: BRAND } } };
    this.row += 1;
    if (logoId != null) {
      this.ws.addImage(logoId, { tl: anchorAt(SHEET_PX - 60, 1), ext: { width: 56, height: 56 } });
    }
  }

  index(items, note) {
    for (const { label, value } of items) {
      const ws = this.ws;
      ws.getRow(this.row).height = 30;
      const l = ws.getCell(this.row, 1);
      l.value = label;
      l.font = { bold: true, color: { argb: TEXT } };
      const v = ws.getCell(this.row, 2);
      v.value = num(value);
      v.numFmt = PCT;
      v.font = { bold: true, size: 18, color: { argb: BRAND_DEEP } };
      ws.mergeCells(this.row, 3, this.row, LAST_COL);
      const h = ws.getCell(this.row, 3);
      h.value = 'Available Sellable Space / Total Sellable Space';
      h.font = { size: 9, color: { argb: MUTED } };
      for (let c = 1; c <= LAST_COL; c++) {
        const cell = ws.getCell(this.row, c);
        cell.fill = fill(BRAND_SOFT);
        cell.alignment = { ...(cell.alignment || {}), vertical: 'middle', indent: c === 1 ? 1 : 0 };
        cell.border = { top: thin(BRAND_LINE), bottom: thin(BRAND_LINE) };
      }
      this.row += 1;
    }
    if (note) {
      this.ws.getCell(this.row, 1).value = 'Note';
      this.ws.getCell(this.row, 1).font = { bold: true, color: { argb: MUTED } };
      this.ws.mergeCells(this.row, 2, this.row, LAST_COL);
      this.ws.getCell(this.row, 2).value = note;
      this.ws.getCell(this.row, 2).font = { bold: true, color: { argb: BRAND_DEEP } };
      this.row += 1;
    }
    this.gap();
  }

  /** Places the chart pictures in rows, as they are arranged on screen. */
  charts(images) {
    const rows = [];
    for (const img of images) {
      const r = rows.find((x) => Math.abs(x.top - img.top) < 4);
      if (r) r.items.push(img);
      else rows.push({ top: img.top, items: [img] });
    }
    for (const r of rows) {
      const left = Math.min(...r.items.map((i) => i.left));
      const right = Math.max(...r.items.map((i) => i.left + i.width));
      const scale = Math.min(1, SHEET_PX / (right - left));
      let tallest = 0;
      for (const i of r.items) {
        const id = this.wb.addImage({ base64: i.png, extension: 'png' });
        const w = i.width * scale;
        const h = i.height * scale;
        this.ws.addImage(id, { tl: anchorAt((i.left - left) * scale, this.row), ext: { width: w, height: h } });
        tallest = Math.max(tallest, h);
      }
      this.row += Math.ceil(tallest / ROW_PX) + 1;
    }
  }

  title(text) {
    const cell = this.ws.getCell(this.row, 1);
    cell.value = text;
    cell.font = { bold: true, size: 13, color: { argb: BRAND_DEEP } };
    this.ws.getRow(this.row).height = 22;
    this.row += 1;
  }

  /**
   * Table with orange header. columns: [{ label, key, fmt?, align?, group? }]
   * rows: [{ values: {key: value}, style?: 'total'|'muted' }]
   */
  table(columns, rows) {
    const ws = this.ws;
    const groups = columns.some((c) => c.group);
    // first sheet column of each table column; `span` lets a column use several sheet columns
    const at = [];
    columns.reduce((col, c) => (at.push(col), col + (c.span || 1)), 1);
    const end = (i) => at[i] + (columns[i].span || 1) - 1;
    const mergeRow = (row) =>
      columns.forEach((c, i) => {
        if (c.span > 1) ws.mergeCells(row, at[i], row, end(i));
      });
    const headStyle = (cell) => {
      cell.fill = fill(BRAND_DEEP);
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = { left: thin('FFE07B00'), right: thin('FFE07B00') };
    };
    const top = this.row;
    if (groups) {
      columns.forEach((c, i) => {
        if (!c.group) ws.mergeCells(top, at[i], top + 1, end(i));
        else if (c.span > 1) ws.mergeCells(top + 1, at[i], top + 1, end(i));
      });
      const first = columns.findIndex((c) => c.group);
      const last = columns.length - 1 - [...columns].reverse().findIndex((c) => c.group);
      ws.mergeCells(top, at[first], top, end(last));
      ws.getCell(top, at[first]).value = columns[first].group;
      columns.forEach((c, i) => {
        ws.getCell(c.group ? top + 1 : top, at[i]).value = c.label;
        for (let k = at[i]; k <= end(i); k++) {
          headStyle(ws.getCell(top, k));
          headStyle(ws.getCell(top + 1, k));
        }
      });
      ws.getRow(top).height = 20;
      ws.getRow(top + 1).height = 30;
      this.row += 2;
    } else {
      mergeRow(top);
      columns.forEach((c, i) => {
        ws.getCell(top, at[i]).value = c.label;
        for (let k = at[i]; k <= end(i); k++) headStyle(ws.getCell(top, k));
      });
      ws.getRow(top).height = 30;
      this.row += 1;
    }
    for (const r of rows) {
      ws.getRow(this.row).height = 18;
      mergeRow(this.row);
      columns.forEach((c, i) => {
        const cell = ws.getCell(this.row, at[i]);
        const v = r.values[c.key];
        cell.value = v === undefined ? null : v;
        if (c.fmt) cell.numFmt = c.fmt;
        cell.alignment = { vertical: 'middle', horizontal: c.align || (i === 0 ? 'left' : 'right'), indent: i === 0 ? 1 : 0 };
        cell.border = { bottom: thin(LINE) };
        cell.font = { color: { argb: r.style === 'muted' ? 'FFA8A29E' : TEXT }, bold: i === 0 && c.boldFirst !== false };
        if (r.style === 'total') {
          cell.fill = fill(BRAND_SOFT);
          cell.font = { bold: true, color: { argb: BRAND_DEEP } };
          cell.border = { top: { style: 'medium', color: { argb: BRAND } }, bottom: thin(BRAND_LINE) };
        }
        if (c.status && typeof v === 'number' && r.style !== 'total') {
          const lv = LEVEL[level(v)];
          if (lv) {
            cell.fill = fill(lv.fill);
            cell.font = { bold: true, color: { argb: lv.font } };
          }
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        }
        // merged cells draw their own borders and fill per sheet column
        for (let k = at[i] + 1; k <= end(i); k++) {
          const other = ws.getCell(this.row, k);
          other.border = cell.border;
          if (cell.fill) other.fill = cell.fill;
        }
      });
      this.row += 1;
    }
    this.gap();
  }

  text(lines, { boxed = false } = {}) {
    for (const line of lines) {
      const cell = this.merged(line, { font: { size: 10, color: { argb: 'FF44403C' } } });
      if (boxed) cell.fill = fill('FFFAFAFA');
    }
  }
}

const OVERSEAS_COLS = [
  { label: 'Site', key: 'name' },
  { label: 'Measurement', key: 'm', align: 'center' },
  { label: 'DC Capacity', key: 'capacity', fmt: NUM },
  { label: 'Occupied Volume', key: 'commit', fmt: NUM },
  { label: 'Utilization %', key: 'utilization', fmt: PCT, status: true },
  { label: 'Actual Sellable', key: 'sellable', fmt: NUM },
];
const overseasRows = (rows) =>
  rows.map((r) => ({ values: { name: r.name, m: 'CBM', capacity: num(r.capacity), commit: num(r.commit), utilization: num(r.utilization), sellable: num(r.sellable) } }));

const TREND_NAMES = {
  KFC: 'KFC - Kandana DC',
  OFC: 'OFC - Orugodawatta DC',
  PFC: 'PFC - Peliyagoda DC',
  EGF: 'EGF - Expo Global Freeport',
  LPSP: 'LPSP - SPAR Warehouse',
  INDIA: 'India',
  ID_BATAM: 'Indonesia Batam',
  MY_BR: 'Malaysia Bukit Raja',
  MY_JB: 'Malaysia Johor Bahru',
};

function dataSheet(wb, name, title, date, head, rows, { widths, formats = {} }) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.columns = widths.map((width) => ({ width }));
  ws.getCell('A1').value = title;
  ws.getCell('A1').font = { bold: true, size: 14, color: { argb: BRAND_DEEP } };
  ws.getCell('A2').value = `As at ${longDate(date)}`;
  ws.getCell('A2').font = { color: { argb: MUTED } };
  const h = ws.getRow(4);
  head.forEach((label, i) => {
    const c = h.getCell(i + 1);
    c.value = label;
    c.fill = fill(BRAND_DEEP);
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.alignment = { vertical: 'middle', wrapText: true };
  });
  h.height = 30;
  rows.forEach((values, r) => {
    const row = ws.getRow(5 + r);
    values.forEach((v, i) => {
      const c = row.getCell(i + 1);
      c.value = v;
      if (formats[i]) c.numFmt = formats[i];
    });
  });
  if (rows.length) ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: head.length } };
  return ws;
}

/**
 * @param {object} p
 * @param {object} p.report       the saved report
 * @param {object} p.trends       full trend history { key: [[date, value], ...] }
 * @param {HTMLElement[]} p.sections  the on-screen report pages (Sri Lanka, India, Other)
 * @param {string} p.logoUrl
 * @param {(msg: string) => void} [p.onProgress]
 * @returns {Promise<Blob>}
 */
export async function buildReportExcel({ report, trends, sections, logoUrl, onProgress }) {
  const res = report.result;
  const sl = res.srilanka;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'DSS Portal';
  wb.created = new Date();
  wb.title = `Result Report ${report.reportDate}`;

  let logoId = null;
  try {
    logoId = wb.addImage({ base64: await urlToBase64(logoUrl), extension: 'jpeg' });
  } catch {
    /* report without logo */
  }

  /** Captures the report page once and cuts out every chart, keeping its on-screen position. */
  const chartsOf = async (section, i) => {
    const cards = [...(section?.querySelectorAll('.chart-card') || [])];
    if (!cards.length) return [];
    onProgress?.(`Creating Excel… page ${i + 1} of ${sections.length}`);
    const base = section.getBoundingClientRect();
    const canvas = await html2canvas(section, { scale: SCALE, backgroundColor: '#ffffff', logging: false, useCORS: true });
    return cards.map((card) => {
      const r = card.getBoundingClientRect();
      const x = r.left - base.left;
      const y = r.top - base.top;
      return { png: crop(canvas, x, y, r.width, r.height), top: y, left: x, width: r.width, height: r.height };
    });
  };

  /* ---- Sri Lanka ---- */
  {
    const s = new ReportSheet(wb, 'Sri Lanka');
    s.header({ title: 'DC Utilization Report - Sri Lanka', scope: 'Sri Lanka', date: report.reportDate, logoId });
    s.index([{ label: 'Sellable Space Index', value: sl.index }], sl.note);
    s.charts(await chartsOf(sections[0], 0));
    s.title('Summary');
    const slRow = (r, style) => ({
      style,
      values: {
        name: r.name,
        m: 'CBM',
        capacity: num(r.capacity),
        commit: num(r.commit),
        actual: num(r.actual),
        utilization: num(r.utilization),
        sellable: num(r.sellable),
        revenue: r.hasMoney ? num(r.revenue) : '–',
        profit: r.hasMoney ? num(r.profit) : '–',
      },
    });
    const inTotal = sl.rows.filter((r) => r.inTotal);
    const extra = sl.rows.filter((r) => !r.inTotal);
    s.table(
      [
        { label: 'Site', key: 'name' },
        { label: 'Measurement', key: 'm', align: 'center' },
        { label: 'DC Capacity', key: 'capacity', fmt: NUM },
        { label: 'Occupied Volume with Min Bill Commitment', key: 'commit', fmt: NUM },
        { label: 'Actual Occupied Volume', key: 'actual', fmt: NUM },
        { label: 'Utilization %', key: 'utilization', fmt: PCT, status: true },
        { label: 'Actual Sellable', key: 'sellable', fmt: NUM },
        { label: 'Revenue (LKR)', key: 'revenue', fmt: NUM, group: 'Opportunity Cost For the Day' },
        { label: 'Net Profit (LKR)', key: 'profit', fmt: NUM, group: 'Opportunity Cost For the Day' },
      ],
      [
        ...inTotal.map((r) => slRow(r)),
        ...extra.filter((r) => r.key !== 'BELOW25').map((r) => slRow(r, 'muted')),
        slRow({ ...sl.total, name: 'Total', hasMoney: true }, 'total'),
        ...extra.filter((r) => r.key === 'BELOW25').map((r) => slRow({ ...r, hasMoney: false })),
      ],
    );
    if (extra.some((r) => r.key !== 'BELOW25')) {
      s.row -= 1;
      s.text(['Rows in grey are not included in the Total.']);
      s.gap();
    }
    s.title('Minimum Billable Commitment CBM');
    s.table(
      [
        { label: 'Site', key: 'site', boldFirst: false },
        { label: 'Client Code', key: 'code', align: 'left' },
        { label: 'Client Name', key: 'client', align: 'left', span: 3 },
        { label: 'Below 25', key: 'below25', group: 'Min. Billable Commitment CBM' },
        { label: 'Ambient', key: 'ambient', group: 'Min. Billable Commitment CBM' },
        { label: '2C-8C', key: 'cold', group: 'Min. Billable Commitment CBM' },
      ],
      (res.minCommitments || []).map((m) => ({ values: { site: m.site, code: m.code, client: m.client, below25: num(m.below25), ambient: num(m.ambient), cold: num(m.cold) } })),
    );
    s.text(
      [
        'Note: The Utilized CBM of the Clients who have agreed to a Minimum billable commitment storage CBM is considered as follows.',
        'If In housed CBM > Minimum Billable Commitment Storage CBM, Utilization CBM = In housed CBM.',
        'If In housed CBM < Minimum Billable Commitment Storage CBM, Utilization CBM = Minimum Billable Commitment CBM.',
      ],
      { boxed: true },
    );
  }

  /* ---- India ---- */
  {
    const s = new ReportSheet(wb, 'India');
    s.header({ title: 'VIP DC Utilization - India', scope: 'India', date: report.reportDate, logoId });
    s.index([{ label: 'Sellable Space Index', value: res.india.index }]);
    s.charts(await chartsOf(sections[1], 1));
    s.title('Summary');
    s.table(OVERSEAS_COLS, overseasRows(res.india.rows));
  }

  /* ---- Malaysia & Indonesia ---- */
  {
    const s = new ReportSheet(wb, 'Malaysia & Indonesia');
    s.header({ title: 'Other DC Utilization - Malaysia & Indonesia', scope: 'Malaysia & Indonesia', date: report.reportDate, logoId });
    s.index([
      { label: 'Malaysia Sellable Space Index', value: res.malaysia.index },
      { label: 'Indonesia Sellable Space Index', value: res.indonesia.index },
    ]);
    s.charts(await chartsOf(sections[2], 2));
    s.title('Summary');
    s.table(OVERSEAS_COLS, overseasRows([...res.malaysia.rows, ...res.indonesia.rows]));
  }

  onProgress?.('Finishing Excel…');

  /* ---- Data sheets ---- */
  const keys = Object.keys(TREND_NAMES).filter((k) => trends[k]?.length);
  for (const k of Object.keys(trends)) if (!keys.includes(k) && trends[k]?.length) keys.push(k);
  const maps = Object.fromEntries(keys.map((k) => [k, new Map(trends[k])]));
  const dates = [...new Set(keys.flatMap((k) => trends[k].map(([d]) => d)))].sort();
  dataSheet(
    wb,
    'Trends',
    'DC Utilization % - Trends',
    report.reportDate,
    ['Date', ...keys.map((k) => TREND_NAMES[k] || k)],
    dates.map((d) => [d, ...keys.map((k) => num(maps[k].get(d)))]),
    { widths: [12, ...keys.map(() => 18)], formats: Object.fromEntries(keys.map((_, i) => [i + 1, PCT])) },
  );
  dataSheet(
    wb,
    'Source Values',
    `Values read from the uploaded Summary sheet (${report.fileName || ''})`,
    report.reportDate,
    ['Item', 'Field', 'Cell', 'Value'],
    (report.sources || []).map((s) => [s.label, s.field, s.cell, num(s.value)]),
    { widths: [34, 30, 10, 16], formats: { 3: NUM } },
  );
  const warnings = [...(report.warnings || []), ...(res.warnings || [])];
  if (warnings.length) {
    dataSheet(wb, 'Warnings', 'Check before sending', report.reportDate, ['Warning'], warnings.map((w) => [w]), { widths: [120] });
  }

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

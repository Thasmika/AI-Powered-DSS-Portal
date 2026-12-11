/*
 * Summary Report layout: an exact copy of the client's "Summary Report.xlsx" (sheet "Summary").
 * Used for both the on-screen tables and the Excel download.
 * Needs: Engine result object; ExcelJS (npm) for the download.
 *
 * Original sheet layout (6 months → columns E..J):
 *   B2  CBM Summary            header row 4,  rows 5–22
 *   B24 Yards Summary          header row 26, rows 27–44
 *   B46 Forecasted Storage…    header row 47 (D = opening month), rows 48–50
 *                              header row 52 (D = opening month), rows 53–55
 *                              header row 57,                     rows 58–63
 */
import Engine from './engine.js';
import ExcelJS from 'exceljs';

const Report = (function (root) {
  'use strict';

  // Exact colours of the original (Office 2013–2022 theme accents with Excel tints).
  const COLORS = {
    header: 'FFD9E1F2',               // accent1 +80%
    n1: 'FF8EA9DB', n2: 'FFB4C6E7', n3: 'FFD9E1F2', // accent1 +40/+60/+80% (inbound/outbound labels)
    t1: 'FFFFD966', t2: 'FFFFE699', t3: 'FFFFF2CC', // accent4 +40/+60/+80% (total labels)
    tData: 'FFF9FAE2',                // total value cells
    yellow: 'FFFFFF00',               // storage block flow cells
    green: 'FFA9D08E',                // storage CBM cells (accent6 +40%)
  };
  const ACC = '_(* #,##0_);_(* \\(#,##0\\);_(* "-"??_);_(@_)'; // Excel "Comma [0]" accounting format
  // Exact column widths of the original (as stored in its XML).
  const COL_WIDTHS = { B: 14.44140625, C: 17.44140625, D: 12.44140625, E: 15.6640625, F: 13.44140625, G: 12.44140625, H: 12.33203125, I: 11, J: 12.88671875 };
  const EXTRA_WIDTH = 12.88671875;

  // ---------- row model ----------
  function sectionGroups(d, unit) {
    const fs = (svc, pair) => ({ svc, fabs: [['Fleece', pair.F], ['Non-fleece', pair.NF]] });
    return [
      { label: 'Inbound - MS/DP/LB', kind: 'normal', items: [fs('Full Service', d.ms.FS)] },
      { label: 'Inbound Long Term Forecast', kind: 'normal', items: [fs('Full Service', d.lt.FS), fs('Break Bulk', d.lt.BB)] },
      { label: 'Inbound Short Term Forecast', kind: 'normal', items: [fs('Full Service', d.st.FS), fs('Break Bulk', d.st.BB)] },
      { label: 'Outbound Forecast', kind: 'normal', items: [{ fab: 'Fleece', v: d.out.F }, { fab: 'Non-fleece', v: d.out.NF }] },
      { label: `Total Inbound ${unit}`, kind: 'total', items: [fs('Full Service', d.totIn.FS), fs('Break Bulk', d.totIn.BB)] },
      { label: `Total Outbound ${unit}`, kind: 'total', items: [{ fab: 'Fleece', v: d.totOut.F }, { fab: 'Non-fleece', v: d.totOut.NF }] },
    ];
  }

  /** Flatten groups into sheet rows with merge spans: {b, bSpan, c, cSpan, cd, d, v, kind}. */
  function flatten(groups) {
    const rows = [];
    for (const g of groups) {
      const start = rows.length;
      for (const it of g.items) {
        if (it.svc) {
          it.fabs.forEach(([fab, v], k) => rows.push({ c: k === 0 ? it.svc : null, cSpan: k === 0 ? it.fabs.length : 0, d: fab, v, kind: g.kind }));
        } else {
          rows.push({ c: it.fab, cSpan: 1, cd: true, d: null, v: it.v, kind: g.kind }); // label spans C:D
        }
      }
      rows[start].b = g.label;
      rows[start].bSpan = rows.length - start;
    }
    return rows;
  }

  function buildModel(r) {
    const s = r.storage, y = r.yards;
    return {
      cbm: { title: 'CBM Summary', rows: flatten(sectionGroups(r.cbm, 'CBM')) },
      yds: { title: 'Yards Summary', rows: flatten(sectionGroups(r.yards, 'Yards')) },
      storage: {
        title: 'Forecasted Storage CBM & Outbound Yards Summary',
        block1: [
          { label: 'Total Inbound CBM', opening: null, v: s.inboundCbm, kind: 'flow' },
          { label: 'Total Outbound CBM', opening: null, v: s.outboundCbm, kind: 'flow' },
          { label: 'Total Fabric Storage CBM', opening: s.opening, v: s.storageCbm, kind: 'storage' },
        ],
        block2: [
          { label: 'Total Inbound YDS (FS)', opening: null, v: s.inboundYdsFS, kind: 'flow' },
          { label: 'Total Outbound YDS (FS)', opening: null, v: s.outboundYds, kind: 'flow' },
          { label: 'Total Fabric Storage CBM', opening: s.opening, v: s.storageCbm, kind: 'storage' },
        ],
        block3: flatten([
          { label: 'Total Inbound Yards', kind: 'total', items: [
            { svc: 'Full Service', fabs: [['Fleece', y.totIn.FS.F], ['Non-fleece', y.totIn.FS.NF]] },
            { svc: 'Break Bulk', fabs: [['Fleece', y.totIn.BB.F], ['Non-fleece', y.totIn.BB.NF]] }] },
          { label: 'Total Outbound Yards', kind: 'total', items: [{ fab: 'Fleece', v: y.totOut.F }, { fab: 'Non-fleece', v: y.totOut.NF }] },
        ]),
      },
    };
  }

  // ---------- number formatting (same look as Excel's accounting format) ----------
  function fmtAcc(v) {
    if (v == null) return '';
    const n = Math.round(v);
    if (n === 0) return '-';
    const s = Math.abs(n).toLocaleString('en-US');
    return n < 0 ? `(${s})` : s;
  }
  function fmtNum(v, d) {
    if (v == null) return '';
    v = Number(v); // never put a non-number into the HTML (saved results come from the server)
    if (!Number.isFinite(v)) return '';
    if (Math.abs(v) < (d ? 0.005 : 0.5)) return '–';
    return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const css = (argb) => '#' + argb.slice(2);
  const monthLabel = (y, m) => `${root.Engine.MONTH_LABELS[m]}-${String(y).slice(-2)}`;

  // ---------- HTML (mirrors the Excel sheet) ----------
  function numTd(v, extraStyle = '', bold = false) {
    const neg = v != null && Math.round(v) < 0;
    return `<td class="n${neg ? ' neg' : ''}${bold ? ' b' : ''}" style="${extraStyle}">${fmtAcc(v)}</td>`;
  }

  function sectionTableHTML(rows, months) {
    let h = '<div class="scroll"><table class="xl"><thead><tr><th class="blank"></th><th class="blank"></th><th class="blank"></th>';
    h += months.map((m) => `<th>${esc(m.label)}</th>`).join('') + '</tr></thead><tbody>';
    for (const row of rows) {
      const tot = row.kind === 'total';
      const p = tot ? [COLORS.t1, COLORS.t2, COLORS.t3] : [COLORS.n1, COLORS.n2, COLORS.n3];
      h += '<tr>';
      if (row.b) h += `<td class="lb" rowspan="${row.bSpan}" style="background:${css(p[0])}">${esc(row.b)}</td>`;
      if (row.c != null) h += `<td class="lc" ${row.cd ? 'colspan="2"' : `rowspan="${row.cSpan}"`} style="background:${css(p[1])}">${esc(row.c)}</td>`;
      if (!row.cd) h += `<td class="ld" style="background:${css(p[2])}">${esc(row.d)}</td>`;
      h += row.v.map((v) => numTd(v, tot ? `background:${css(COLORS.tData)}` : '', tot)).join('') + '</tr>';
    }
    return h + '</tbody></table></div>';
  }

  function storageTableHTML(rows, months, openLabel) {
    let h = `<div class="scroll"><table class="xl"><thead><tr><th class="blank" colspan="2"></th><th>${esc(openLabel)}</th>`;
    h += months.map((m) => `<th>${esc(m.label)}</th>`).join('') + '</tr></thead><tbody>';
    for (const row of rows) {
      const bg = row.kind === 'storage' ? COLORS.green : COLORS.yellow;
      h += `<tr><td class="lb" colspan="2" style="background:${css(COLORS.t1)}">${esc(row.label)}</td>` + numTd(row.opening);
      h += row.v.map((v) => numTd(v, `background:${css(bg)}`)).join('') + '</tr>';
    }
    return h + '</tbody></table></div>';
  }

  function renderHTML(r) {
    const m = buildModel(r);
    const months = r.horizon;
    const open = r.horizon[0].abs - 1;
    const openLabel = monthLabel(Math.floor(open / 12), open % 12);
    let h = `<h3>${m.cbm.title}</h3>` + sectionTableHTML(m.cbm.rows, months);
    h += `<h3>${m.yds.title}</h3>` + sectionTableHTML(m.yds.rows, months);
    h += `<h3>${m.storage.title}</h3>`;
    h += storageTableHTML(m.storage.block1, months, openLabel) + '<div class="spacer"></div>';
    h += storageTableHTML(m.storage.block2, months, openLabel) + '<div class="spacer"></div>';
    h += sectionTableHTML(m.storage.block3, months);
    h += `<p class="meta">${openLabel} column = opening storage (MKRE inventory ${fmtNum(r.inventory.total, 0)} CBM${r.inventory.date ? ' as at ' + fmtDate(r.inventory.date) : ''}).</p>`;
    return h;
  }

  function renderNotes(r) {
    if (!r.notes.length) return '<p>Nothing was left out.</p>';
    let h = '<div class="scroll"><table class="grid"><thead><tr><th class="l">Type</th><th class="l">Area</th><th class="l">Detail</th><th>Quantity</th><th class="l">Unit</th></tr></thead><tbody>';
    r.notes.forEach((n) => {
      h += `<tr><td>${n.type === 'warning' ? '⚠ Warning' : 'Excluded'}</td><td>${esc(n.source)}</td><td style="white-space:normal">${esc(n.reason)}</td><td class="n">${fmtNum(n.qty, 2)}</td><td>${esc(n.unit)}</td></tr>`;
    });
    return h + '</tbody></table></div>';
  }

  function fmtDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    return `${String(d).padStart(2, '0')}-${root.Engine.MONTH_LABELS[m - 1]}-${y}`;
  }

  // ---------- Excel: Summary sheet, exact copy of the original ----------
  const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const thin = { style: 'thin', color: { indexed: 64 } };
  const box = { top: thin, left: thin, bottom: thin, right: thin };
  const utcMonth = (abs) => new Date(Date.UTC(Math.floor(abs / 12), abs % 12, 1));

  function headerRow(ws, r, firstCol, months, openingAbs) {
    const cells = [];
    if (openingAbs != null) cells.push([4, utcMonth(openingAbs)]);
    months.forEach((h, i) => cells.push([5 + i, utcMonth(h.abs)]));
    for (const [c, v] of cells) {
      if (c < firstCol) continue;
      const cell = ws.getCell(r, c);
      cell.value = v;
      cell.numFmt = 'mmm-yy';
      cell.font = { name: 'Calibri', size: 11, bold: true };
      cell.fill = fill(COLORS.header);
      cell.border = box;
      cell.alignment = { horizontal: 'center' };
    }
  }

  function titleCell(ws, r, text, lastCol) {
    const cell = ws.getCell(r, 2);
    cell.value = text;
    cell.font = { name: 'Calibri', size: 11, bold: true };
    cell.alignment = { horizontal: 'left' };
    ws.mergeCells(r, 2, r, lastCol);
  }

  function sectionRows(ws, r0, rows, nMonths) {
    const last = 4 + nMonths;
    rows.forEach((row, i) => {
      const r = r0 + i;
      const tot = row.kind === 'total';
      const p = tot ? [COLORS.t1, COLORS.t2, COLORS.t3] : [COLORS.n1, COLORS.n2, COLORS.n3];
      for (let c = 2; c <= last; c++) ws.getCell(r, c).border = box;
      if (row.b) {
        const b = ws.getCell(r, 2);
        b.value = row.b;
        b.font = { name: 'Calibri', size: 11, bold: true };
        b.fill = fill(p[0]);
        b.alignment = { vertical: 'middle', wrapText: true };
        if (row.bSpan > 1) ws.mergeCells(r, 2, r + row.bSpan - 1, 2);
      }
      if (row.c != null) {
        const c = ws.getCell(r, 3);
        c.value = row.c;
        c.font = { name: 'Calibri', size: 11, bold: true };
        c.fill = fill(p[1]);
        c.alignment = { horizontal: 'left', vertical: 'middle' };
        if (row.cd) ws.mergeCells(r, 3, r, 4);
        else if (row.cSpan > 1) ws.mergeCells(r, 3, r + row.cSpan - 1, 3);
      }
      if (!row.cd) {
        const d = ws.getCell(r, 4);
        d.value = row.d;
        d.font = { name: 'Calibri', size: 10, bold: true };
        d.fill = fill(p[2]);
      }
      row.v.forEach((v, k) => {
        const cell = ws.getCell(r, 5 + k);
        cell.value = v;
        cell.numFmt = ACC;
        cell.font = { name: 'Calibri', size: 10, bold: tot };
        if (tot) cell.fill = fill(COLORS.tData);
      });
    });
    return r0 + rows.length;
  }

  function storageRows(ws, r0, rows, nMonths) {
    const last = 4 + nMonths;
    rows.forEach((row, i) => {
      const r = r0 + i;
      for (let c = 2; c <= last; c++) ws.getCell(r, c).border = box;
      const b = ws.getCell(r, 2);
      b.value = row.label;
      b.font = { name: 'Calibri', size: 11, bold: true };
      b.fill = fill(COLORS.t1);
      b.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      ws.mergeCells(r, 2, r, 3);
      const d = ws.getCell(r, 4);
      if (row.opening != null) d.value = row.opening;
      d.numFmt = ACC;
      d.font = { name: 'Calibri', size: 10 };
      row.v.forEach((v, k) => {
        const cell = ws.getCell(r, 5 + k);
        cell.value = v;
        cell.numFmt = ACC;
        cell.font = { name: 'Calibri', size: 10 };
        cell.fill = fill(row.kind === 'storage' ? COLORS.green : COLORS.yellow);
      });
    });
    return r0 + rows.length;
  }

  function writeSummarySheet(wb, res) {
    const m = buildModel(res);
    const months = res.horizon;
    const n = months.length;
    const openingAbs = months[0].abs - 1;
    const ws = wb.addWorksheet('Summary', { views: [{ showGridLines: false, zoomScale: 85 }] });
    Object.entries(COL_WIDTHS).forEach(([k, w]) => { ws.getColumn(k).width = w; });
    for (let c = 11; c <= 4 + n; c++) ws.getColumn(c).width = EXTRA_WIDTH;

    // CBM Summary: title row 2, header row 4, data rows 5–22
    titleCell(ws, 2, m.cbm.title, 3);
    headerRow(ws, 4, 5, months);
    let r = sectionRows(ws, 5, m.cbm.rows, n);            // → 23
    // Yards Summary: title row 24, header row 26, data rows 27–44
    titleCell(ws, r + 1, m.yds.title, 3);
    headerRow(ws, r + 3, 5, months);
    r = sectionRows(ws, r + 4, m.yds.rows, n);            // → 45
    // Storage: title row 46, header 47, rows 48–50; header 52, rows 53–55; header 57, rows 58–63
    titleCell(ws, r + 1, m.storage.title, 5);
    headerRow(ws, r + 2, 4, months, openingAbs);
    r = storageRows(ws, r + 3, m.storage.block1, n);      // → 51
    headerRow(ws, r + 1, 4, months, openingAbs);
    r = storageRows(ws, r + 2, m.storage.block2, n);      // → 56
    headerRow(ws, r + 1, 5, months);
    sectionRows(ws, r + 2, m.storage.block3, n);
    applyOriginalQuirks(ws, n);
    return ws;
  }

  /**
   * Cells in the original sheet that don't follow the general pattern. They're kept so the copy is
   * exact: two labels without vertical centring, the unshaded Dec column of the CBM totals, row
   * heights, and the scratch / note cells (A34, K55, L46:M62, T54:U54).
   */
  function applyOriginalQuirks(ws, n) {
    const red = { name: 'Calibri', size: 11, color: { argb: 'FFFF0000' } };
    const fmtOnly = (r, c, numFmt, font) => { const cell = ws.getCell(r, c); cell.numFmt = numFmt; if (font) cell.font = font; };
    ['B5', 'B15', 'B27'].forEach((a) => { ws.getCell(a).alignment = { wrapText: true }; });
    if (n >= 2) for (let r = 17; r <= 22; r++) ws.getCell(r, 6).fill = { type: 'pattern', pattern: 'none' };
    // Long Term Break Bulk Fleece yards: Nov and Dec are empty cells in the original (shown blank, not "-").
    ['E31', 'F31'].forEach((a) => { if (ws.getCell(a).value === 0) ws.getCell(a).value = null; });
    // Empty cells that carry a number format / font in the original (invisible, kept for an exact copy).
    for (let c = 5; c <= 10; c++) { fmtOnly(23, c, ACC); fmtOnly(45, c, ACC); }
    for (let c = 4; c <= 10; c++) fmtOnly(51, c, ACC, red);
    [5, 15, 43, 82].forEach((r) => { ws.getRow(r).height = 14.4; });
    ws.getCell('A34').value = 'Tracking ';
    // Merged label cells: the original has no border on the edge between the merged parts.
    // (Cells of a merged range share one style object in ExcelJS, so each gets its own copy before the change.)
    const noEdge = (addr, edge) => {
      const cell = ws.getCell(addr);
      const border = { ...cell.style.border };
      delete border[edge];
      cell.style = { ...cell.style, border };
    };
    [15, 16, 21, 22, 37, 38, 43, 44, 62, 63].forEach((r) => { noEdge(`C${r}`, 'right'); noEdge(`D${r}`, 'left'); });
    [21, 37, 43, 62].forEach((r) => { noEdge(`B${r}`, 'bottom'); noEdge(`B${r + 1}`, 'top'); });
    // Empty cells in row 53 with a red font in the original (invisible).
    ['A', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U'].forEach((c) => { ws.getCell(`${c}53`).font = red; });

    if (n !== 6) return; // the scratch area is in columns K–U, which hold months in a longer report
    // Column widths of the original (A, S and T keep Excel's default width).
    const widths = { K: 17.44140625, L: 19, M: 11.5546875, N: 20, O: 14.44140625, P: 10, Q: 10, R: 9.109375, U: 14.88671875 };
    Object.entries(widths).forEach(([k, w]) => { ws.getColumn(k).width = w; });
    for (let c = 12; c <= 17; c++) fmtOnly(23, c, ACC);
    [[24, 10], [43, 11], [44, 11], [48, 11], [49, 11], [50, 11], [54, 11], [58, 15]].forEach(([r, c]) => fmtOnly(r, c, ACC));
    fmtOnly(51, 11, ACC, red);
    fmtOnly(53, 11, ACC, red);
    fmtOnly(62, 13, 'd-mmm');
    [63, 64, 65].forEach((r) => fmtOnly(r, 13, '0'));
    // The coloured scratch area of the original (yellow L46:M62, red K55, M58 "-") is left out on request.
    ws.getCell('T54').value = 'KPI';
    ws.getCell('U54').value = 'Nishan asked';
  }

  // ---------- Excel: optional detail sheets ----------
  const NAVY = 'FF0B2540', WHITE = 'FFFFFFFF';
  const FMT_YDS = '#,##0;[Red]-#,##0;"-"';
  function writeTable(ws, headers, rows, fmts) {
    const hdr = ws.addRow(headers);
    hdr.eachCell((c) => { c.fill = fill(NAVY); c.font = { bold: true, color: { argb: WHITE } }; c.border = box; });
    rows.forEach((vals) => {
      const xr = ws.addRow(vals);
      xr.eachCell({ includeEmpty: true }, (c, col) => { c.border = box; if (fmts && fmts[col - 1]) c.numFmt = fmts[col - 1]; });
    });
    ws.columns.forEach((col, i) => { col.width = Math.max(10, Math.min(48, String(headers[i] || '').length + 4)); });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }

  function writeDetailSheets(wb, r, meta) {
    const a = r.assumptions, inv = r.inventory, months = r.horizon;
    const ml = months.map((h) => h.label);
    const isoToDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };

    const wi = wb.addWorksheet('Inputs & Assumptions');
    writeTable(wi, ['Item', 'Value'], [
      ['Generated', new Date(r.generatedAt).toLocaleString()],
      ['Material forecast file', meta.materialName || ''],
      ['MoM projection file', meta.momName || ''],
      ['MKRE inventory date', inv.date ? isoToDate(inv.date) : ''],
      ['PFC (CBM)', inv.pfc],
      ['KFC (CBM)', inv.kfc],
      ['MKRE total (CBM) = opening storage', inv.total],
      ['First report month', months[0].label],
      ['Months in report', months.length],
      ['Yards per non-fleece roll', a.ydsPerRollNonFleece],
      ['Yards per fleece roll', a.ydsPerRollFleece],
      ['CBM per non-fleece roll', a.cbmPerRollNonFleece],
      ['CBM per fleece roll', a.cbmPerRollFleece],
      ['Yards per garment', a.ydsPerGarment],
      ['Outbound plants start with', a.outboundPlantPrefix],
      ['Excluded customer groups', a.outboundExcludeGroups],
      ['MoM months in file', (r.sources.momMonths || []).join(', ')],
    ]);
    wi.getColumn(1).width = 38; wi.getColumn(2).width = 60;
    wi.getCell('B5').numFmt = 'd-mmm-yy';

    const wl = wb.addWorksheet('Long Term In');
    writeTable(wl, ['Verticality', 'Country', 'Fabric', 'Factory code', 'FS / BB', ...ml, 'Outside horizon'],
      r.detail.longTerm.map((d) => [d.vert, d.country, d.fabric, d.factory, d.service, ...d.months, d.outside]),
      [null, null, null, null, null, ...ml.map(() => FMT_YDS), FMT_YDS]);

    const wm = wb.addWorksheet('MS DP LB');
    writeTable(wm, ['Program', 'Line', 'Fabric', ...ml, 'Basis'],
      r.detail.msdplb.map((d) => [d.block, d.line, d.fabric, ...d.months, d.sources.map((s, i) => s && `${ml[i]}: ${s}`).filter(Boolean).join('; ')]),
      [null, null, null, ...ml.map(() => FMT_YDS)]);
    wm.getColumn(4 + ml.length).width = 70;

    const wo = wb.addWorksheet('Outbound');
    writeTable(wo, ['Source', 'Customer', 'Customer group', 'Plant', 'Product family', 'Fabric', ...ml.map((x) => x + ' (pcs)')],
      r.detail.outbound.map((d) => [d.source, d.customer, d.group, d.plant, d.family, d.fabric, ...d.months]),
      [null, null, null, null, null, null, ...ml.map(() => FMT_YDS)]);
    wo.addRow([]);
    const sumRow = (label, arr) => { const xr = wo.addRow([label, '', '', '', '', '', ...arr]); xr.font = { bold: true }; arr.forEach((_, i) => { xr.getCell(7 + i).numFmt = FMT_YDS; }); };
    sumRow('Pieces – Fleece', r.outboundPcs.F);
    sumRow('Pieces – Non-fleece', r.outboundPcs.NF);
    sumRow(`Yards – Fleece (× ${a.ydsPerGarment})`, r.yards.out.F);
    sumRow(`Yards – Non-fleece (× ${a.ydsPerGarment})`, r.yards.out.NF);

    const wn = wb.addWorksheet('Notes');
    writeTable(wn, ['Type', 'Area', 'Detail', 'Quantity', 'Unit'],
      r.notes.map((x) => [x.type === 'warning' ? 'Warning' : 'Excluded', x.source, x.reason, x.qty, x.unit]), [null, null, null, '#,##0.00']);
    wn.getColumn(3).width = 90;
  }

  /** opts.includeDetails: add the trace sheets after "Summary" (default false → only the Summary sheet, like the original). */
  async function exportExcel(r, meta = {}, opts = {}) {
    const ExcelJS = root.ExcelJS;
    if (!ExcelJS) throw new Error('The Excel library did not load. Check the internet connection and reload the page.');
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Warehouse Volume Forecast';
    wb.created = new Date();
    writeSummarySheet(wb, r);
    if (opts.includeDetails) writeDetailSheets(wb, r, meta);
    return wb.xlsx.writeBuffer();
  }

  return { buildModel, renderHTML, renderNotes, exportExcel, fmtNum, fmtAcc, fmtDate };
})({ Engine, ExcelJS });

export default Report;

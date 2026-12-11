/*
 * Kreeda Warehouse Volume Forecast: calculation engine.
 * Pure functions with no DOM access (ES module version for the DSS Portal, sub-module 1.2).
 * The rules are documented in CALCULATION_LOGIC.md.
 *
 * Input sheets are given as { sheetName: rows }, where rows is an array of arrays
 * (SheetJS sheet_to_json(ws, { header: 1, raw: true, defval: null })).
 */
const Engine = (function () {
  'use strict';

  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const DEFAULT_ASSUMPTIONS = {
    ydsPerRollNonFleece: 69,
    ydsPerRollFleece: 50,
    cbmPerRollNonFleece: 0.125,
    cbmPerRollFleece: 0.2,
    ydsPerGarment: 0.8,
    horizonMonths: 6,
    outboundPlantPrefix: 'S_',
    outboundExcludeGroups: 'CMP Sales',
  };

  // ---------- small helpers ----------
  const text = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
  const upper = (v) => text(v).toUpperCase();
  const isBlank = (v) => text(v) === '';
  function num(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const s = text(v).replace(/,/g, '');
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  function monthIndex(v) {
    const s = upper(v);
    const m = s.match(/^([A-Z]{3})/);
    return m ? MONTHS.indexOf(m[1]) : -1;
  }
  const absOf = (y, m) => y * 12 + m;
  const fromAbs = (abs) => ({ y: Math.floor(abs / 12), m: ((abs % 12) + 12) % 12 });
  const absLabel = (abs) => {
    const { y, m } = fromAbs(abs);
    return `${MONTH_LABELS[m]}-${String(y).slice(-2)}`;
  };

  /** Excel serial number, Date, "m/d/yyyy" or "yyyy-mm-dd" → absolute month number (or null). */
  function dateToAbs(v) {
    if (v instanceof Date && !isNaN(v)) return absOf(v.getFullYear(), v.getMonth());
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      const d = new Date(Math.round((v - 25569) * 86400000));
      return absOf(d.getUTCFullYear(), d.getUTCMonth());
    }
    const s = text(v);
    let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // m/d/yyyy (client format)
    if (m) return absOf(+m[3], +m[1] - 1);
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return absOf(+m[1], +m[2] - 1);
    if (/^\d{5}(\.\d+)?$/.test(s)) return dateToAbs(Number(s));
    return null;
  }

  /** Give a year-less month name the year that puts it nearest the first report month. */
  function anchorAbs(mIdx, startAbs) {
    const y0 = fromAbs(startAbs).y;
    let best = null;
    for (let y = y0 - 1; y <= y0 + 1; y++) {
      const a = absOf(y, mIdx);
      const d = a - startAbs;
      if (d < -5 || d > 6) continue; // window [-5, +6]
      if (best === null || Math.abs(d) < Math.abs(best - startAbs)) best = a;
    }
    return best;
  }

  /** Assign absolute months to an ordered list of month columns (continuing forward). */
  function sequenceMonths(cols, startAbs) {
    let prev = null;
    for (const c of cols) {
      if (prev === null) c.abs = anchorAbs(c.idx, startAbs);
      else c.abs = prev.abs + ((c.idx - prev.idx + 12) % 12 || 12);
      prev = c;
    }
    return cols;
  }

  function fabricOf(label) {
    const u = upper(label);
    if (!u) return null;
    if (u.includes('NON')) return 'NF';
    if (u.includes('FLEECE')) return 'F';
    return 'NF'; // TEES and anything else that isn't fleece
  }

  function buildHorizon(startAbs, n) {
    const h = [];
    for (let i = 0; i < n; i++) {
      const abs = startAbs + i;
      const { y, m } = fromAbs(abs);
      h.push({ abs, y, m, label: absLabel(abs) });
    }
    return h;
  }

  const zeros = (n) => new Array(n).fill(0);

  // A small ledger of quantities that were left out, for the Notes sheet.
  function makeNotes() {
    const items = [];
    return {
      items,
      excluded(source, reason, qty, unit = 'yds') {
        if (!qty) return;
        const key = source + '|' + reason + '|' + unit;
        const hit = items.find((x) => x.key === key);
        if (hit) hit.qty += qty;
        else items.push({ key, type: 'excluded', source, reason, qty, unit });
      },
      warn(source, message) {
        items.push({ key: source + '|' + message, type: 'warning', source, reason: message, qty: null, unit: '' });
      },
    };
  }

  // ---------- sheet finders ----------
  function findSheet(sheets, predicate, preferredNames) {
    const names = Object.keys(sheets);
    const ordered = [
      ...names.filter((n) => preferredNames.some((p) => upper(n).includes(p))),
      ...names.filter((n) => !preferredNames.some((p) => upper(n).includes(p))),
    ];
    for (const n of ordered) {
      const r = predicate(sheets[n] || []);
      if (r) return { name: n, rows: sheets[n], info: r };
    }
    return null;
  }

  function findLongTermHeader(rows) {
    for (let r = 0; r < Math.min(rows.length, 30); r++) {
      const row = rows[r] || [];
      const cFS = row.findIndex((v) => /^FS\s*\/\s*BB$/.test(upper(v)));
      const cFab = row.findIndex((v) => /FLEECE\s*\/\s*NON\s*FLEECE/.test(upper(v)));
      if (cFS >= 0 && cFab >= 0) return { r, cFS, cFab };
    }
    return null;
  }

  function hasFabTypeHeader(rows) {
    return rows.some((row) => (row || []).some((v) => upper(v) === 'FAB TYPE')) ? true : null;
  }

  function findMoMHeader(rows) {
    for (let r = 0; r < Math.min(rows.length, 30); r++) {
      const row = rows[r] || [];
      const idx = (re) => row.findIndex((v) => re.test(upper(v)));
      const cPlant = idx(/^PLANT$/);
      const cPF = idx(/^PRODUCT FAMILY$/);
      const cSrc = idx(/^SOURCE$/);
      if (cPlant >= 0 && cPF >= 0 && cSrc >= 0) {
        return { r, cPlant, cPF, cSrc, cCust: idx(/^CUSTOMER$/), cCust2: idx(/^CUSTOMER 2$/) };
      }
    }
    return null;
  }

  /** Which client file is this? Returns 'material', 'mom' or null. */
  function detectFileType(sheets) {
    if (findSheet(sheets, findLongTermHeader, ['DATA'])) return 'material';
    if (findSheet(sheets, findMoMHeader, ['DATA'])) return 'mom';
    return null;
  }

  // ---------- A. Long-term inbound ----------
  function parseLongTerm(sheets, horizon, notes) {
    const found = findSheet(sheets, findLongTermHeader, ['DATA']);
    if (!found) throw new Error('Material forecast file: no sheet with the "FS / BB" and "FLEECE / NON FLEECE" columns was found.');
    const { rows, info } = found;
    const hdr = rows[info.r] || [];
    const sub = rows[info.r + 1] || [];
    const colOf = (re) => hdr.findIndex((v) => re.test(upper(v)));
    const cVert = colOf(/VERTICAL/);
    const cCountry = colOf(/COUNTRY/);
    const cFactory = hdr.findIndex((v) => upper(v) === 'FACTORY CODE');

    const buckets = [];
    sub.forEach((v, c) => {
      if (!/^FAB\s*I\s*\/?\s*H$/.test(upper(v))) return;
      let q = -1;
      for (let k = c - 1; k >= Math.max(0, c - 3); k--) if (/QTY/.test(upper(sub[k]))) { q = k; break; }
      if (q >= 0) buckets.push({ qtyCol: q, fabCol: c, label: text(hdr[q]) });
    });
    if (!buckets.length) throw new Error('Material forecast file: no "QTY / YDS" + "FAB I/H" column pairs were found.');

    const first = horizon[0].abs, last = horizon[horizon.length - 1].abs;
    const out = { FS: { F: zeros(horizon.length), NF: zeros(horizon.length) }, BB: { F: zeros(horizon.length), NF: zeros(horizon.length) } };
    const detail = [];
    let carry = { vert: '', country: '', fab: '' };

    for (let r = info.r + 2; r < rows.length; r++) {
      const row = rows[r] || [];
      if (row.some((v) => /GRAND TOTAL/.test(upper(v)))) break;
      if (row.every(isBlank)) continue;
      const vert = text(row[cVert]) || carry.vert;
      const country = text(row[cCountry]) || carry.country;
      const fabLabel = text(row[info.cFab]) || carry.fab;
      carry = { vert, country, fab: fabLabel };
      const factory = text(row[cFactory]);
      const svcRaw = upper(row[info.cFS]);
      const svc = svcRaw === 'FS' ? 'FS' : svcRaw === 'BB' ? 'BB' : null;
      const fab = fabricOf(fabLabel) || 'NF';
      const line = { vert, country, fabric: fabLabel, factory, service: text(row[info.cFS]) || '(blank)', months: zeros(horizon.length), outside: 0 };
      let lineTotal = 0;

      for (const b of buckets) {
        const q = num(row[b.qtyCol]);
        if (!q) continue;
        lineTotal += q;
        if (!svc) { notes.excluded('Long Term inbound', `Service type "${text(row[info.cFS]) || 'blank'}" is not FS/BB`, q); continue; }
        const abs = dateToAbs(row[b.fabCol]);
        if (abs === null) { notes.excluded('Long Term inbound', `${svc} row has no FAB I/H date`, q); continue; }
        if (abs < first) { notes.excluded('Long Term inbound', 'FAB I/H before first report month', q); line.outside += q; continue; }
        if (abs > last) { notes.excluded('Long Term inbound', 'FAB I/H after last report month', q); line.outside += q; continue; }
        const i = abs - first;
        out[svc][fab][i] += q;
        line.months[i] += q;
      }
      if (svc && lineTotal) detail.push(line);
    }
    return { yards: out, detail, sheet: found.name, buckets: buckets.map((b) => b.label) };
  }

  // ---------- B. MS / DP / LB (ShortTerm sheet) ----------
  function parseShortTerm(sheets, horizon, notes) {
    const found = findSheet(sheets, hasFabTypeHeader, ['SHORT']);
    if (!found) throw new Error('Material forecast file: no ShortTerm sheet with a "Fab type" header was found.');
    const rows = found.rows;
    const first = horizon[0].abs, last = horizon[horizon.length - 1].abs;
    const out = { FS: { F: zeros(horizon.length), NF: zeros(horizon.length) } };
    const detail = [];

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r] || [];
      const cFab = row.findIndex((v) => upper(v) === 'FAB TYPE');
      if (cFab < 0) continue;
      const block = row.slice(0, cFab).map(text).filter(Boolean).join(' ') || 'Program';

      // Split the month header into segments (Actual, then Average) and other labels (e.g. TBA).
      const segments = [];
      const otherCols = [];
      let cur = null, prevIdx = -1;
      for (let c = cFab + 1; c < row.length; c++) {
        const lab = text(row[c]);
        if (!lab) continue;
        const mi = monthIndex(lab);
        if (mi < 0) { otherCols.push({ col: c, label: lab }); cur = null; prevIdx = -1; continue; }
        if (!cur || mi !== (prevIdx + 1) % 12) { cur = []; segments.push(cur); }
        cur.push({ col: c, idx: mi, label: lab });
        prevIdx = mi;
      }
      segments.forEach((s) => sequenceMonths(s, first));

      // Data rows under the header.
      let lastFab = 'NF';
      for (let rr = r + 1; rr < rows.length; rr++) {
        const d = rows[rr] || [];
        if (d.some((v) => upper(v) === 'FAB TYPE')) break;
        if (d.every(isBlank)) break;
        const fabLabel = text(d[cFab]);
        const fab = fabLabel ? fabricOf(fabLabel) : lastFab;
        lastFab = fab;
        const lineLabel = d.slice(0, cFab).map(text).filter(Boolean).join(' ');
        const actual = new Map(), avg = new Map();
        let lastAvgAbs = -Infinity, lastAvgVal = null;
        segments.forEach((seg, si) => seg.forEach((c) => {
          const v = num(d[c.col]);
          if (v === null) return;
          if (si === 0) actual.set(c.abs, v);
          else {
            avg.set(c.abs, v);
            if (c.abs > lastAvgAbs) { lastAvgAbs = c.abs; lastAvgVal = v; }
          }
        }));
        // Notes for quantities that aren't used.
        for (const [abs, v] of actual) {
          if (abs < first) notes.excluded('MS/DP/LB inbound', `${block}: actual month ${absLabel(abs)} is before the first report month`, v);
          else if (abs > last) notes.excluded('MS/DP/LB inbound', `${block}: actual month ${absLabel(abs)} is after the last report month`, v);
        }
        for (const oc of otherCols) {
          const v = num(d[oc.col]);
          if (v) notes.excluded('MS/DP/LB inbound', `${block}: "${oc.label}" has no month`, v);
        }

        const months = zeros(horizon.length);
        const sources = new Array(horizon.length).fill('');
        horizon.forEach((h, i) => {
          if (actual.has(h.abs)) { months[i] = actual.get(h.abs); sources[i] = 'Actual'; }
          else if (avg.has(h.abs)) { months[i] = avg.get(h.abs); sources[i] = 'Average'; }
          else if (lastAvgVal !== null && h.abs > lastAvgAbs) { months[i] = lastAvgVal; sources[i] = 'Average (repeated)'; }
          out.FS[fab][i] += months[i];
        });
        detail.push({ block, line: lineLabel, fabric: fab === 'F' ? 'Fleece' : 'Non-fleece', months, sources });
      }
    }
    return { yards: out, detail, sheet: found.name };
  }

  // ---------- D. Outbound (MoM Data sheet) ----------
  function parseOutbound(sheets, horizon, a, notes) {
    const found = findSheet(sheets, findMoMHeader, ['DATA']);
    if (!found) throw new Error('MoM projection file: no sheet with the "Source", "Plant" and "Product Family" columns was found.');
    const { rows, info } = found;
    const hdr = rows[info.r];
    const first = horizon[0].abs, last = horizon[horizon.length - 1].abs;
    const monthCols = [];
    for (let c = info.cPF + 1; c < hdr.length; c++) {
      const mi = monthIndex(hdr[c]);
      if (mi >= 0) monthCols.push({ col: c, idx: mi, label: text(hdr[c]) });
    }
    sequenceMonths(monthCols, first);
    if (!monthCols.length) throw new Error('MoM projection file: no month columns were found after "Product Family".');

    const prefix = upper(a.outboundPlantPrefix);
    const excludeGroups = String(a.outboundExcludeGroups || '').split(',').map(upper).filter(Boolean);
    const pcs = { F: zeros(horizon.length), NF: zeros(horizon.length) };
    const detail = [];
    const covered = new Set();

    for (let r = info.r + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const plant = text(row[info.cPlant]);
      if (!plant) continue;
      const group = text(row[info.cCust2]);
      const pf = upper(row[info.cPF]);
      const fab = pf.includes('FLEECE') && !pf.includes('NON') ? 'F' : 'NF';
      const rowTotal = monthCols.reduce((s, c) => s + (num(row[c.col]) || 0), 0);
      if (!upper(plant).startsWith(prefix)) { notes.excluded('Outbound', `Plant ${plant} is not a Kreeda (${a.outboundPlantPrefix}) plant`, rowTotal, 'pcs'); continue; }
      if (excludeGroups.includes(upper(group))) { notes.excluded('Outbound', `Customer group ${group} is excluded`, rowTotal, 'pcs'); continue; }
      const months = zeros(horizon.length);
      for (const c of monthCols) {
        const v = num(row[c.col]) || 0;
        if (c.abs < first || c.abs > last) { notes.excluded('Outbound', `Month ${absLabel(c.abs)} is outside the report horizon`, v, 'pcs'); continue; }
        const i = c.abs - first;
        covered.add(i);
        pcs[fab][i] += v;
        months[i] += v;
      }
      detail.push({ source: text(row[info.cSrc]), customer: text(row[info.cCust]), group, plant, family: text(row[info.cPF]), fabric: fab === 'F' ? 'Fleece' : 'Non-fleece', months });
    }
    const missing = horizon.filter((_, i) => !covered.has(i)).map((h) => h.label);
    if (missing.length) notes.warn('Outbound', `The MoM file has no data for ${missing.join(', ')}. Outbound is 0 for these months, so storage there is overstated.`);
    return { pcs, detail, sheet: found.name, monthsInFile: monthCols.map((c) => absLabel(c.abs)) };
  }

  // ---------- E/F. Run everything ----------
  /**
   * @param {object} p
   * @param {object} p.materialSheets  { name: rows } of the Consolidated Supplier Material Forecast
   * @param {object} p.momSheets       { name: rows } of the MoM Projection
   * @param {object} p.inventory       { date: 'yyyy-mm-dd', pfc: number, kfc: number }
   * @param {object} [p.start]         { y, m } first report month (default: month of inventory date, else first MoM month)
   * @param {object} [p.assumptions]
   */
  function run(p) {
    const a = Object.assign({}, DEFAULT_ASSUMPTIONS, p.assumptions || {});
    for (const k of ['ydsPerRollNonFleece', 'ydsPerRollFleece', 'cbmPerRollNonFleece', 'cbmPerRollFleece', 'ydsPerGarment', 'horizonMonths']) {
      a[k] = Number(a[k]);
      if (!(a[k] > 0)) throw new Error(`Assumption "${k}" must be a number greater than 0.`);
    }
    a.horizonMonths = Math.min(24, Math.round(a.horizonMonths));

    let startAbs;
    if (p.start && Number.isFinite(p.start.y)) startAbs = absOf(p.start.y, p.start.m);
    else if (p.inventory && p.inventory.date) startAbs = dateToAbs(p.inventory.date);
    if (startAbs == null) throw new Error('Choose the first report month (or enter the inventory date).');

    const horizon = buildHorizon(startAbs, a.horizonMonths);
    const n = horizon.length;
    const notes = makeNotes();

    const lt = parseLongTerm(p.materialSheets, horizon, notes);
    const ms = parseShortTerm(p.materialSheets, horizon, notes);
    const ob = parseOutbound(p.momSheets, horizon, a, notes);

    const toYds = (arr) => arr.map((v) => v * a.ydsPerGarment);
    const yards = {
      ms: { FS: ms.yards.FS },
      lt: lt.yards,
      st: { FS: { F: zeros(n), NF: zeros(n) }, BB: { F: zeros(n), NF: zeros(n) } },
      out: { F: toYds(ob.pcs.F), NF: toYds(ob.pcs.NF) },
    };
    const add = (...arrs) => horizon.map((_, i) => arrs.reduce((s, x) => s + x[i], 0));
    yards.totIn = {
      FS: { F: add(yards.ms.FS.F, yards.lt.FS.F, yards.st.FS.F), NF: add(yards.ms.FS.NF, yards.lt.FS.NF, yards.st.FS.NF) },
      BB: { F: add(yards.lt.BB.F, yards.st.BB.F), NF: add(yards.lt.BB.NF, yards.st.BB.NF) },
    };
    yards.totOut = { F: yards.out.F.slice(), NF: yards.out.NF.slice() };

    const cbmF = (arr) => arr.map((v) => (v / a.ydsPerRollFleece) * a.cbmPerRollFleece);
    const cbmNF = (arr) => arr.map((v) => (v / a.ydsPerRollNonFleece) * a.cbmPerRollNonFleece);
    const conv = (pair) => ({ F: cbmF(pair.F), NF: cbmNF(pair.NF) });
    const cbm = {
      ms: { FS: conv(yards.ms.FS) },
      lt: { FS: conv(yards.lt.FS), BB: conv(yards.lt.BB) },
      st: { FS: conv(yards.st.FS), BB: conv(yards.st.BB) },
      out: conv(yards.out),
      totIn: { FS: conv(yards.totIn.FS), BB: conv(yards.totIn.BB) },
      totOut: conv(yards.totOut),
    };

    const pfc = Number(p.inventory && p.inventory.pfc) || 0;
    const kfc = Number(p.inventory && p.inventory.kfc) || 0;
    const opening = pfc + kfc;
    if (!opening) notes.warn('Inventory', 'Opening stock (PFC + KFC) is 0, so storage will be understated.');

    const inboundCbm = add(cbm.totIn.FS.F, cbm.totIn.FS.NF);
    const outboundCbm = add(cbm.totOut.F, cbm.totOut.NF);
    const storage = [];
    horizon.forEach((_, i) => storage.push((i ? storage[i - 1] : opening) + inboundCbm[i] - outboundCbm[i]));

    const result = {
      generatedAt: new Date().toISOString(),
      assumptions: a,
      horizon,
      inventory: { date: (p.inventory && p.inventory.date) || '', pfc, kfc, total: opening },
      openingLabel: absLabel(startAbs - 1),
      yards,
      cbm,
      storage: {
        opening,
        inboundCbm,
        outboundCbm,
        storageCbm: storage,
        inboundYdsFS: add(yards.totIn.FS.F, yards.totIn.FS.NF),
        outboundYds: add(yards.totOut.F, yards.totOut.NF),
      },
      outboundPcs: ob.pcs,
      detail: { longTerm: lt.detail, msdplb: ms.detail, outbound: ob.detail },
      sources: { longTermSheet: lt.sheet, shortTermSheet: ms.sheet, momSheet: ob.sheet, momMonths: ob.monthsInFile, buckets: lt.buckets },
      notes: notes.items,
    };
    return result;
  }

  return { run, detectFileType, DEFAULT_ASSUMPTIONS, MONTH_LABELS, _internal: { dateToAbs, monthIndex, anchorAbs, sequenceMonths } };
})();

export default Engine;

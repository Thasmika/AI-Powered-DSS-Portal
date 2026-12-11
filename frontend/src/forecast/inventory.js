/*
 * MKRE inventory from the Corber "Current Inventory Report" exports (Module 1.2).
 *   MASK.xlsx   (Wh NUGE, client MASK)   → PFC CBM
 *   MASKRE.xlsx (Wh ESKD, client MASKRE) → KFC CBM
 * The value is the total of the `Cbm` column for fabric rows only (`Inventory Type` = FB);
 * trims (TR) and other types are left out and reported. The inventory date is the export's `Downloaded Date`.
 *
 * Low-memory reader. The MASKRE export is a 14 MB .xlsx whose sheet unpacks to ~100 MB of XML with
 * 46,000 rows x 63 columns. Loading it with a full Excel library builds ~3 million cell objects
 * (700 MB+ of memory, enough to crash the browser tab), so instead the sheet is unzipped and scanned
 * a piece at a time, and only the 5 columns that are needed are kept.
 */
import { Inflate } from 'fflate';

const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

/** Which MKRE warehouse a client code / warehouse id belongs to. */
const SLOT_BY_CLIENT = { MASK: 'pfc', MASKRE: 'kfc' };
const SLOT_BY_WH = { NUGE: 'pfc', ESKD: 'kfc' };
const HEADER_SEARCH_ROWS = 15;

/** "02/11/2026 06:21:50" (dd/mm/yyyy), an Excel date number or a Date → "2026-11-02" (or null). */
function toIsoDate(v) {
  const pad = (n) => String(n).padStart(2, '0');
  if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400000));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const m = String(v ?? '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${pad(+m[2])}-${pad(+m[1])}`;
  const iso = String(v ?? '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

const mostCommon = (counts) => Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || '';

/* ---------------- minimal zip reader (central directory + streaming inflate) ---------------- */

function zipEntries(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null; // not a zip (e.g. an old .xls)
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const names = new TextDecoder();
  const entries = {};
  for (let k = 0; k < count; k++) {
    if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) return null;
    const nlen = dv.getUint16(p + 28, true);
    const name = names.decode(u8.subarray(p + 46, p + 46 + nlen));
    entries[name] = { method: dv.getUint16(p + 10, true), csize: dv.getUint32(p + 20, true), offset: dv.getUint32(p + 42, true) };
    p += 46 + nlen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return { u8, dv, entries };
}

/** Streams one zip entry as text: onText(chunk) is called with pieces of the file; return false to stop early. */
function streamText(zip, name, onText) {
  const e = zip.entries[name];
  if (!e) return false;
  const { u8, dv } = zip;
  const start = e.offset + 30 + dv.getUint16(e.offset + 26, true) + dv.getUint16(e.offset + 28, true);
  const data = u8.subarray(start, start + e.csize);
  const dec = new TextDecoder('utf-8');
  const STEP = 1 << 20;
  let stop = false;
  if (e.method === 0) {
    for (let i = 0; i < data.length && !stop; i += STEP) {
      const last = i + STEP >= data.length;
      if (onText(dec.decode(data.subarray(i, i + STEP), { stream: !last })) === false) stop = true;
    }
    return true;
  }
  if (e.method !== 8) throw new Error(`unsupported zip compression (${e.method})`);
  const inflate = new Inflate((chunk, final) => {
    if (!stop && onText(dec.decode(chunk, { stream: !final })) === false) stop = true;
  });
  for (let i = 0; i < data.length && !stop; i += STEP) inflate.push(data.subarray(i, i + STEP), i + STEP >= data.length);
  return true;
}

/** Calls onElement(xml) for each complete <tag>…</tag> in a streamed entry; return false to stop. */
function eachElement(zip, name, closeTag, onElement) {
  let carry = '';
  return streamText(zip, name, (text) => {
    carry += text;
    const end = carry.lastIndexOf(closeTag);
    if (end < 0) return true;
    const cut = end + closeTag.length;
    const done = carry.slice(0, cut);
    carry = carry.slice(cut);
    return onElement(done);
  });
}

const ENTITY = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unescapeXml = (s) =>
  s.indexOf('&') < 0
    ? s
    : s.replace(/&(lt|gt|amp|quot|apos|#x[0-9a-fA-F]+|#\d+);/g, (_, g) =>
        ENTITY[g] || String.fromCodePoint(g[1] === 'x' ? parseInt(g.slice(2), 16) : Number(g.slice(1)))
      );
const textOf = (xml) => {
  const src = xml.indexOf('<rPh') < 0 ? xml : xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, ''); // skip phonetic runs
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let m;
  while ((m = re.exec(src))) out += m[1];
  return unescapeXml(out);
};

/** Sheet paths in workbook order, and the shared-strings path. */
function workbookParts(zip) {
  const small = (name) => {
    let s = '';
    streamText(zip, name, (t) => {
      s += t;
    });
    return s;
  };
  const wb = small('xl/workbook.xml');
  if (!wb) return null; // e.g. a binary .xlsb
  const rels = small('xl/_rels/workbook.xml.rels');
  const target = {};
  let shared = null;
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = m[1].match(/\bId="([^"]+)"/)?.[1];
    const t = m[1].match(/\bTarget="([^"]+)"/)?.[1];
    const type = m[1].match(/\bType="([^"]+)"/)?.[1] || '';
    if (!t) continue;
    const path = t.startsWith('/') ? t.slice(1) : `xl/${t.replace(/^\.\//, '')}`;
    target[id] = path;
    if (/\/sharedStrings$/.test(type)) shared = path;
  }
  const sheets = [...wb.matchAll(/<sheet\b([^>]*)\/?>/g)]
    .map((m) => target[m[1].match(/\br:id="([^"]+)"/)?.[1] || m[1].match(/\bid="([^"]+)"/)?.[1]])
    .filter(Boolean);
  if (!sheets.length && zip.entries['xl/worksheets/sheet1.xml']) sheets.push('xl/worksheets/sheet1.xml');
  return { sheets, shared: shared || (zip.entries['xl/sharedStrings.xml'] ? 'xl/sharedStrings.xml' : null) };
}

function colIndex(ref) {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const c = ref.charCodeAt(i);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

/**
 * Reads a Corber inventory export from the raw .xlsx bytes.
 * Returns null if the file isn't one (so the caller can read it as a client file), otherwise
 * { slot: 'pfc' | 'kfc' | null, fabricCbm, otherCbm: { TR: 13.8, ... }, rows, date, wh, client }.
 */
export function inventoryFromXlsx(bytes) {
  const zip = zipEntries(bytes);
  if (!zip) return null;
  const parts = workbookParts(zip);
  if (!parts || !parts.sheets.length) return null;

  // Shared strings (text cells point into this list). Only the text is kept.
  const strings = [];
  if (parts.shared) {
    eachElement(zip, parts.shared, '</si>', (xml) => {
      const re = /<si>([\s\S]*?)<\/si>|<si\/>/g;
      let m;
      while ((m = re.exec(xml))) strings.push(m[1] ? textOf(m[1]) : '');
      return true;
    });
  }

  const cellValue = (attrs, inner) => {
    const t = attrs.match(/\bt="([^"]+)"/)?.[1] || 'n';
    if (t === 'inlineStr') return textOf(inner || '');
    const v = inner?.match(/<v>([\s\S]*?)<\/v>/)?.[1];
    if (v == null) return null;
    if (t === 's') return strings[Number(v)] ?? '';
    if (t === 'str' || t === 'e') return unescapeXml(v);
    if (t === 'b') return v === '1';
    const n = Number(v);
    return Number.isFinite(n) ? n : unescapeXml(v);
  };
  const CELL = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  const ROW = /<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g;

  for (const sheet of parts.sheets) {
    let col = null; // column positions once the header row is found
    let rowsSeen = 0;
    let fabricCbm = 0;
    let rows = 0;
    const otherCbm = {};
    const whCount = {};
    const clientCount = {};
    const dateCount = {};
    const count = (map, key) => {
      if (key) map[key] = (map[key] || 0) + 1;
    };

    eachElement(zip, sheet, '</row>', (xml) => {
      ROW.lastIndex = 0;
      let r;
      while ((r = ROW.exec(xml))) {
        const body = r[1] || '';
        // Read the cells of this row: all of them while looking for the header, then only the 5 needed columns.
        const cells = {};
        let pos = 0;
        CELL.lastIndex = 0;
        let c;
        while ((c = CELL.exec(body))) {
          const ref = c[1].match(/\br="([A-Z]+)\d*"/)?.[1];
          const idx = ref ? colIndex(ref) : pos;
          pos = idx + 1;
          if (col && !col.want.has(idx)) continue;
          cells[idx] = cellValue(c[1], c[2]);
        }
        if (!col) {
          rowsSeen++;
          const find = (label) => {
            for (const [i, v] of Object.entries(cells)) if (norm(v) === label) return Number(i);
            return -1;
          };
          const h = { cbm: find('CBM'), type: find('INVENTORY TYPE'), wh: find('WH ID'), client: find('CLIENT CODE'), date: find('DOWNLOADED DATE') };
          if (h.cbm >= 0 && h.type >= 0 && (h.wh >= 0 || h.client >= 0)) {
            col = { ...h, want: new Set(Object.values(h).filter((i) => i >= 0)) };
          } else if (rowsSeen >= HEADER_SEARCH_ROWS) {
            return false; // not an inventory export: stop reading this sheet
          }
          continue;
        }
        const raw = cells[col.cbm];
        const cbm = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '').replace(/,/g, ''));
        if (!Number.isFinite(cbm)) continue;
        rows++;
        const type = norm(cells[col.type]) || '(blank)';
        if (type === 'FB') fabricCbm += cbm;
        else otherCbm[type] = (otherCbm[type] || 0) + cbm;
        if (col.wh >= 0) count(whCount, norm(cells[col.wh]));
        if (col.client >= 0) count(clientCount, norm(cells[col.client]));
        if (col.date >= 0) count(dateCount, toIsoDate(cells[col.date]));
      }
      return true;
    });

    if (col) {
      const client = mostCommon(clientCount);
      const wh = mostCommon(whCount);
      return { slot: SLOT_BY_CLIENT[client] || SLOT_BY_WH[wh] || null, fabricCbm, otherCbm, rows, date: mostCommon(dateCount) || null, wh, client };
    }
  }
  return null;
}

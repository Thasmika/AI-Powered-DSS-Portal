/**
 * Module 1.4 - reads one uploaded report in a worker thread (so a 20 MB Korber export never blocks the portal)
 * and recognises it from its contents. Uses the first sheet; if that is not recognised, tries the other sheets.
 */
const { parentPort, workerData } = require('worker_threads');
const { readReport, sheetCount } = require('./read');
const { detectClient, detectKorber } = require('./engine');

const { buf, name, kind, mapping } = workerData;
const data = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
let last = 0;
const progress = (rows, total, phase) => {
  const now = Date.now();
  if (now - last < 250 && phase === 'Reading rows') return;
  last = now;
  parentPort.postMessage({ progress: { rows, total, phase } });
};

try {
  let table = readReport(data, name, 0, progress, !!mapping);
  let type = null;
  if (!mapping) {
    const detect = kind === 'client' ? detectClient : detectKorber;
    type = detect(table);
    if (!type && data[0] === 0x50 && data[1] === 0x4b) {
      const n = sheetCount(data);
      for (let i = 1; i < n && !type; i++) {
        const other = readReport(data, name, i, progress);
        const t = detect(other);
        if (t) {
          table = other;
          type = t;
        }
      }
    }
  }
  parentPort.postMessage({ done: { type, table } });
} catch (e) {
  parentPort.postMessage({ error: e.message || String(e) });
}

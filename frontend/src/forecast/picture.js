/*
 * Module 1.2: the Summary Report as one picture (PNG), for sharing on Teams / WhatsApp / email.
 * It is the same coloured tables as the on-screen report (CBM Summary, Yards Summary, Storage),
 * under a header with the logo, the inventory date and the MKRE opening stock.
 */
import html2canvas from 'html2canvas';
import Report from './report.js';
import logoUrl from '../assets/logo-wide.png';
import { longDate } from '../format.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const cbm = (v) => Math.round(v).toLocaleString('en-US');

/** Returns the picture as a PNG Blob. Needs the forecast CSS (forecast.css) to be loaded. */
export async function buildForecastPicture(result) {
  const h = result.horizon;
  const inv = result.inventory;
  const warnings = (result.notes || []).filter((n) => n.type === 'warning');

  const host = document.createElement('div');
  host.className = 'fc fc-picture';
  host.innerHTML = `
    <div class="fcp-head">
      <img src="${logoUrl}" alt="3PL EFL" />
      <div>
        <div class="fcp-eyebrow">KFC Activewear Volume Forecast · Kreeda MKRE warehouse</div>
        <div class="fcp-title">Summary Report as at ${esc(longDate(inv.date))}</div>
        <div class="fcp-sub">${esc(h[0].label)} to ${esc(h[h.length - 1].label)} · MKRE inventory ${cbm(inv.total)} CBM (PFC ${cbm(inv.pfc)} + KFC ${cbm(inv.kfc)})</div>
      </div>
    </div>
    <div class="fc-report">${Report.renderHTML(result)}</div>
    ${warnings.map((w) => `<div class="fcp-warn">⚠ ${esc(w.reason)}</div>`).join('')}
    <div class="fcp-foot">DSS Portal · 3PL EFL · Decision Support System</div>`;
  document.body.appendChild(host);
  try {
    const img = host.querySelector('img');
    await (img.decode ? img.decode().catch(() => {}) : Promise.resolve());
    if (document.fonts?.ready) await document.fonts.ready;
    const canvas = await html2canvas(host, { scale: 2, backgroundColor: '#ffffff', logging: false, useCORS: true });
    const blob = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the picture.'))), 'image/png'));
    return blob;
  } finally {
    host.remove();
  }
}

/** File name used for the picture, the Excel file and their share links. */
export function forecastFileName(result, ext) {
  const h = result.horizon;
  const stamp = result.inventory.date || new Date().toISOString().slice(0, 10);
  return `Summary Report - ${h[0].label} to ${h[h.length - 1].label} (as at ${stamp}).${ext}`;
}

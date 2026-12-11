/**
 * Builds a PDF (A4 landscape) from the report pages shown on screen, charts included.
 * Every `.rpage` section starts on a new PDF page. A section taller than one page is split
 * between blocks or table rows, never through the middle of a chart.
 */
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';

const PAGE_W = 297;
const PAGE_H = 210;
const MARGIN = 9;
const FOOTER = 6;
const SCALE = 2;
/** A page may be shrunk down to this size to fit one more block instead of leaving a gap. */
const MIN_FIT = 0.8;
/** Cut this many CSS px above a block so its top border stays with it. */
const CUT_ABOVE = 3;

/** Y offsets (in canvas px) where the section may be split. */
function breakPoints(section) {
  const top = section.getBoundingClientRect().top;
  const els = [...section.children, ...section.querySelectorAll('.grid-sl > *, .grid-trends > *, .grid-3 > *, tbody tr, .note-block')];
  const ys = els.map((el) => Math.floor((el.getBoundingClientRect().top - top - CUT_ABOVE) * SCALE));
  return [...new Set(ys)].filter((y) => y > 0).sort((a, b) => a - b);
}

/** Splits a section of `height` px into page slices [start, end), cutting only at break points when possible. */
function slices(height, pageH, points) {
  const maxH = Math.floor(pageH / MIN_FIT);
  const out = [];
  let start = 0;
  while (start < height - 2) {
    let end;
    if (height - start <= maxH) end = height;
    else {
      const within = points.filter((y) => y > start + pageH * 0.3 && y <= start + pageH);
      const stretched = points.filter((y) => y > start + pageH && y <= start + maxH);
      const best = within[within.length - 1];
      if (best && best >= start + pageH * 0.7) end = best;
      else if (stretched.length) end = stretched[stretched.length - 1];
      else end = best || start + pageH;
    }
    out.push([start, end]);
    start = end;
  }
  return out;
}

async function capture(section) {
  return html2canvas(section, {
    scale: SCALE,
    backgroundColor: '#ffffff',
    useCORS: true,
    logging: false,
    onclone: (doc, el) => {
      el.style.boxShadow = 'none';
      el.style.border = '0';
      el.style.borderRadius = '0';
    },
  });
}

/**
 * @param {HTMLElement[]} sections  the report pages to include
 * @param {{ title: string, footer: string }} meta
 * @param {(done: number, total: number) => void} [onProgress]
 * @returns {Promise<Blob>}
 */
export async function buildReportPdf(sections, meta, onProgress) {
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({ title: meta.title, creator: 'DSS Portal' });
  const contentW = PAGE_W - MARGIN * 2;
  const contentH = PAGE_H - MARGIN * 2 - FOOTER;

  const parts = [];
  for (let i = 0; i < sections.length; i++) {
    onProgress?.(i, sections.length);
    const section = sections[i];
    const points = breakPoints(section);
    const canvas = await capture(section);
    const pxPerMm = canvas.width / contentW;
    for (const [y0, y1] of slices(canvas.height, Math.floor(contentH * pxPerMm), points)) {
      const piece = document.createElement('canvas');
      piece.width = canvas.width;
      piece.height = y1 - y0;
      const ctx = piece.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, piece.width, piece.height);
      ctx.drawImage(canvas, 0, y0, canvas.width, piece.height, 0, 0, canvas.width, piece.height);
      parts.push({ data: piece.toDataURL('image/jpeg', 0.92), h: piece.height / pxPerMm });
    }
  }
  onProgress?.(sections.length, sections.length);

  parts.forEach((p, i) => {
    if (i) pdf.addPage();
    const fit = Math.min(1, contentH / p.h);
    const w = contentW * fit;
    pdf.addImage(p.data, 'JPEG', MARGIN + (contentW - w) / 2, MARGIN, w, p.h * fit, undefined, 'FAST');
    pdf.setFontSize(8);
    pdf.setTextColor(120, 130, 125);
    pdf.text(meta.footer, MARGIN, PAGE_H - MARGIN + 2);
    pdf.text(`Page ${i + 1} of ${parts.length}`, PAGE_W - MARGIN, PAGE_H - MARGIN + 2, { align: 'right' });
  });
  return pdf.output('blob');
}

import { readFileSync } from 'node:fs';
import PDFDocument from 'pdfkit';
import type { WeeklySummary } from '@dss/shared';

const BRAND = '#f57000';
const HEADER_FILL = '#f4f5f7';
const TEXT = '#18222d';
const MUTED = '#4a5866';
const RULE = '#d5dae0';
const BAD = '#8e2520';

/** The "3PL | efl" lockup, shipped with this package (assets/). */
const LOCKUP = readFileSync(new URL('../../assets/3pl-efl-lockup.png', import.meta.url));

function longDate(value: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Colombo',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(value));
}

interface Column {
  label: string;
  width: number;
  align?: 'left' | 'right';
}

/**
 * The weekly management PDF (FR-SOP-23, PLT-12) built with pdfkit and its built-in Helvetica,
 * so no font files or outside services are needed.
 */
export function renderWeeklyPdf(summary: WeeklySummary, generatedAt = new Date()): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 40,
    info: {
      Title: `Weekly management report, week ending ${summary.weekEnding}`,
      Author: 'DSS Operations Control Tower',
    },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottom = doc.page.height - doc.page.margins.bottom;

  const ensureRoom = (height: number) => {
    if (doc.y + height > bottom) doc.addPage();
  };

  const heading = (text: string) => {
    ensureRoom(40);
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(13).fillColor(TEXT).text(text, left, doc.y, { width });
    doc.moveDown(0.3);
  };

  const table = (columns: Column[], rows: string[][], highlight?: (row: string[]) => boolean) => {
    const rowHeight = 18;
    const drawRow = (cells: string[], bold: boolean, fill?: string, colour = TEXT) => {
      ensureRoom(rowHeight);
      const y = doc.y;
      if (fill) doc.rect(left, y, width, rowHeight).fill(fill);
      let x = left;
      doc
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(9)
        .fillColor(colour);
      columns.forEach((column, i) => {
        doc.text(cells[i] ?? '', x + 4, y + 5, {
          width: column.width - 8,
          align: column.align ?? 'left',
          lineBreak: false,
          ellipsis: true,
        });
        x += column.width;
      });
      doc.strokeColor(RULE).lineWidth(0.5);
      doc
        .moveTo(left, y + rowHeight)
        .lineTo(left + width, y + rowHeight)
        .stroke();
      doc.y = y + rowHeight;
    };
    drawRow(
      columns.map((c) => c.label),
      true,
      HEADER_FILL,
    );
    if (rows.length === 0) drawRow(['None'], false, undefined, MUTED);
    for (const row of rows) drawRow(row, false, undefined, highlight?.(row) ? BAD : TEXT);
  };

  doc.image(LOCKUP, left, 22, { height: 30 });
  doc
    .font('Helvetica-Bold')
    .fontSize(15)
    .fillColor(TEXT)
    .text('DSS Operations Control Tower', left + 110, 22, { width: width - 110, align: 'right' });
  doc
    .font('Helvetica')
    .fontSize(10)
    .fillColor(MUTED)
    .text('Weekly management report', left + 110, 41, { width: width - 110, align: 'right' });
  doc.rect(left, 64, width, 3).fill(BRAND);
  doc.y = 80;
  doc
    .font('Helvetica')
    .fontSize(10)
    .fillColor(TEXT)
    .text(
      `Week ending ${longDate(summary.to)} (${longDate(summary.from)} to ${longDate(summary.to)})`,
      left,
      doc.y,
      { width },
    );
  doc
    .fillColor(MUTED)
    .text(`Scope: ${summary.scopeLabel}. Made ${longDate(generatedAt.toISOString())}.`, { width });

  heading('Headline figures');
  table(
    [
      { label: 'Measure', width: width * 0.7 },
      { label: 'Value', width: width * 0.3, align: 'right' },
    ],
    summary.headline.map((h) => [h.label, h.value]),
  );

  heading('By warehouse');
  const quarter = width / 4;
  table(
    [
      { label: 'Warehouse', width: quarter },
      { label: 'In workflow', width: quarter, align: 'right' },
      { label: 'Over SLA', width: quarter, align: 'right' },
      { label: 'New Active versions', width: quarter, align: 'right' },
    ],
    summary.warehouses.map((w) => [w.code, String(w.open), String(w.overSla), String(w.published)]),
  );

  heading('Most overdue stages');
  table(
    [
      { label: 'SOP', width: width * 0.2 },
      { label: 'Stage', width: width * 0.32 },
      { label: 'Team', width: width * 0.1 },
      { label: 'Assigned to', width: width * 0.24 },
      { label: 'SLA days over', width: width * 0.14, align: 'right' },
    ],
    summary.overdue.map((o) => [o.sopCode, o.stage, o.team, o.assignee, String(o.daysOverdue)]),
    () => true,
  );

  doc.moveDown(1.5);
  ensureRoom(20);
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor(MUTED)
    .text('Internal - Confidential. Status colours are always paired with words.', left, doc.y, {
      width,
    });
  doc.end();
  return done;
}

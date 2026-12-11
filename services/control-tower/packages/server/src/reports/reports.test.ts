import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { WeeklySummary } from '@dss/shared';
import { reportWorkbook } from './export.js';
import { renderWeeklyPdf } from './weekly-pdf.js';

const summary: WeeklySummary = {
  scopeLabel: 'All warehouses and clients',
  weekEnding: '2026-11-16',
  from: '2026-11-09T02:30:00.000Z',
  to: '2026-11-16T02:30:00.000Z',
  headline: [
    { label: 'SOPs registered', value: '12' },
    { label: 'Open stages over SLA', value: '2' },
  ],
  warehouses: [{ code: 'WH01', open: 3, overSla: 1, published: 1 }],
  overdue: Array.from({ length: 40 }, (_, i) => ({
    sopCode: `WH01-C${i}`,
    stage: '4. Client confirmation',
    team: 'MBD',
    assignee: 'Test MBD Member',
    daysOverdue: 40 - i,
  })),
};

describe('weekly PDF', () => {
  it('renders a PDF, adding pages when the tables are long', async () => {
    const pdf = await renderWeeklyPdf(summary, new Date('2026-11-16T02:30:00.000Z'));
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(2000);
    const pages = pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? [];
    expect(pages.length).toBeGreaterThanOrEqual(2);
  });
});

describe('report workbook', () => {
  it('keeps numbers, formats dates and escapes formulas', async () => {
    const data = await reportWorkbook({
      title: 'Over SLA list',
      columns: [
        { key: 'sopCode', label: 'SOP ID' },
        { key: 'dueAt', label: 'Due', type: 'datetime' },
        { key: 'daysOverdue', label: 'SLA days over', type: 'number' },
      ],
      rows: [{ sopCode: '=cmd()', dueAt: '2026-11-16T20:00:00.000Z', daysOverdue: 4, sopId: 9 }],
      summary: [{ label: 'Open stages over SLA', value: '1' }],
      filters: [{ label: 'Warehouse', value: 'WH01' }],
      madeAt: '2026-11-17 10:00',
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(data as unknown as ExcelJS.Buffer);
    const sheet = workbook.getWorksheet('Report')!;
    expect(sheet.getRow(1).values).toEqual([undefined, 'SOP ID', 'Due', 'SLA days over']);
    expect(sheet.getRow(2).values).toEqual([undefined, "'=cmd()", '2026-11-17 01:30', 4]);
    expect(sheet.rowCount).toBe(2);
    const about = workbook.getWorksheet('About')!;
    expect(about.getRow(5).values).toEqual([undefined, 'Filter: Warehouse', 'WH01']);
    expect(about.getRow(6).values).toEqual([undefined, 'Open stages over SLA', '1']);
  });
});

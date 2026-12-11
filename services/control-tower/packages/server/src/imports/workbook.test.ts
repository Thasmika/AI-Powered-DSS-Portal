import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { checkImportRows, type ImportContext } from '@dss/shared';
import {
  buildImportTemplate,
  ImportReadError,
  readImportWorkbook,
  writeErrorReport,
  writeImportWorkbook,
} from './workbook.js';

async function open(data: Buffer): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(data as unknown as ExcelJS.Buffer);
  return workbook;
}

describe('import workbook', () => {
  it('builds a template with the SOPs and Instructions sheets', async () => {
    const workbook = await open(await buildImportTemplate(['WH01', 'WH02']));
    expect(workbook.worksheets.map((s) => s.name)).toEqual(['SOPs', 'Instructions']);
    const headings = workbook.getWorksheet('SOPs')!.getRow(1).values as unknown[];
    expect(headings).toContain('Warehouse code');
    expect(headings).toContain('File name');
    await expect(readImportWorkbook(await buildImportTemplate([]))).rejects.toThrow(/no SOP rows/);
  });

  it('reads back rows, including real Excel dates and numbers, and skips empty rows', async () => {
    const data = await writeImportWorkbook(
      [
        {
          warehouseCode: 'WH01',
          level: 'Client',
          clientCode: 'ABC',
          title: 'Inbound receiving',
          ownerEmail: 'owner@example.com',
          versionNo: 3,
          effectiveDate: new Date(Date.UTC(2026, 0, 15)),
        },
        {},
        { warehouseCode: 'WH02', level: 'General', title: 'Safety', versionNo: 1 },
      ],
      [],
    );
    const rows = await readImportWorkbook(data);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      rowNumber: 2,
      warehouseCode: 'WH01',
      versionNo: '3',
      effectiveDate: '2026-01-15',
      clientName: '',
    });
    expect(rows[1].rowNumber).toBe(4);
  });

  it('refuses files that are not workbooks or lack the headings', async () => {
    await expect(readImportWorkbook(Buffer.from('not a workbook'))).rejects.toBeInstanceOf(
      ImportReadError,
    );
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('SOPs').addRow(['Warehouse code', 'Title']);
    const data = Buffer.from(await workbook.xlsx.writeBuffer());
    await expect(readImportWorkbook(data)).rejects.toThrow(/missing these headings: Level/);
  });

  it('writes the error report with every problem and the totals', async () => {
    const rows = await readImportWorkbook(
      await writeImportWorkbook([{ warehouseCode: 'WH77', level: 'General', title: 'X' }], []),
    );
    const context: ImportContext = {
      warehouses: new Map(),
      clients: new Map(),
      users: new Map(),
      existingSops: new Map(),
      fileNames: new Set(),
      today: '2026-11-17',
    };
    const workbook = await open(await writeErrorReport(rows, checkImportRows(rows, context)));
    const problems = workbook.getWorksheet('Problems')!;
    expect(problems.rowCount).toBeGreaterThan(3);
    expect(String(problems.getRow(2).getCell(4).value)).toMatch(/is empty|does not exist/);
    const totals = workbook.getWorksheet('Totals')!;
    const totalRow = totals
      .getRows(1, totals.rowCount)!
      .find((r) => r.getCell(1).value === 'Total')!;
    expect(totalRow.getCell(3).value).toBe(1);
    expect(totalRow.getCell(6).value).toBe(1);
  });
});

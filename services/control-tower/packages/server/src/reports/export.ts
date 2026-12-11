import ExcelJS from 'exceljs';
import { cellText, type ReportColumn, type ReportRow, safeSpreadsheetText } from '@dss/shared';

/**
 * One report as an Excel workbook (PLT-12): a sheet with the rows, and the summary figures and
 * filters on a second sheet. Numbers stay numbers; text that looks like a formula is escaped.
 */
export async function reportWorkbook(input: {
  title: string;
  columns: readonly ReportColumn[];
  rows: readonly ReportRow[];
  summary: readonly { label: string; value: string }[];
  filters: readonly { label: string; value: string }[];
  madeAt: string;
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'DSS Operations Control Tower';

  const sheet = workbook.addWorksheet('Report', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = input.columns.map((c) => ({
    header: c.label,
    key: c.key,
    width: Math.min(60, Math.max(12, c.label.length + 4)),
  }));
  sheet.getRow(1).font = { bold: true };
  for (const row of input.rows) {
    sheet.addRow(
      Object.fromEntries(
        input.columns.map((c) => {
          const value = row[c.key] ?? null;
          if (typeof value === 'number' && (c.type === 'number' || c.type === 'percent')) {
            return [c.key, value];
          }
          return [c.key, safeSpreadsheetText(cellText(c, value))];
        }),
      ),
    );
  }

  const about = workbook.addWorksheet('About');
  about.columns = [
    { header: 'Item', key: 'item', width: 32 },
    { header: 'Value', key: 'value', width: 60 },
  ];
  about.getRow(1).font = { bold: true };
  about.addRow({ item: 'Report', value: input.title });
  about.addRow({ item: 'Made', value: input.madeAt });
  about.addRow({ item: 'Rows', value: input.rows.length });
  for (const f of input.filters) about.addRow({ item: `Filter: ${f.label}`, value: f.value });
  for (const s of input.summary)
    about.addRow({ item: s.label, value: safeSpreadsheetText(s.value) });

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

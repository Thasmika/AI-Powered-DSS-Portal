import ExcelJS from 'exceljs';
import {
  IMPORT_COLUMNS,
  IMPORT_MAX_ROWS,
  IMPORT_SHEET_NAME,
  type ImportCheck,
  type ImportColumnKey,
  type ImportRawRow,
  type ImportTotals,
  SOP_LEVEL_LABELS,
} from '@dss/shared';

/**
 * The import workbook (C-11): the template people fill in, reading it back, and the
 * "Import error report" the dry run writes. Uses exceljs only (no Excel needed).
 */

/** A problem with the workbook as a whole; the batch is marked FAILED with this text. */
export class ImportReadError extends Error {}

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFDCE6F1' },
};

async function toBuffer(workbook: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function styleHeader(row: ExcelJS.Row): void {
  row.font = { bold: true };
  row.eachCell((cell) => {
    cell.fill = HEADER_FILL;
  });
}

/** The template: an empty SOPs sheet with one column per field, and an Instructions sheet. */
export async function buildImportTemplate(warehouseCodes: string[]): Promise<Buffer> {
  return writeImportWorkbook([], warehouseCodes);
}

/**
 * A workbook in the template layout with the given rows. The template is this with no
 * rows; the tests use it to make sample workbooks of made-up data.
 */
export async function writeImportWorkbook(
  rows: Partial<Record<ImportColumnKey, string | number | Date>>[],
  warehouseCodes: string[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'DSS Operations Control Tower';

  const sheet = workbook.addWorksheet(IMPORT_SHEET_NAME, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = IMPORT_COLUMNS.map((column) => ({
    header: column.header,
    key: column.key,
    width: Math.max(16, column.header.length + 4),
  }));
  styleHeader(sheet.getRow(1));
  sheet.getColumn('effectiveDate').numFmt = 'yyyy-mm-dd';
  for (const row of rows) sheet.addRow(row);

  const levelColumn = IMPORT_COLUMNS.findIndex((c) => c.key === 'level') + 1;
  for (let r = 2; r <= Math.max(rows.length + 1, 501); r++) {
    sheet.getCell(r, levelColumn).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['"Client,General"'],
      showErrorMessage: true,
      error: 'Write Client or General',
    };
  }

  const help = workbook.addWorksheet('Instructions');
  help.columns = [
    { header: 'Column', key: 'column', width: 26 },
    { header: 'Needed', key: 'needed', width: 10 },
    { header: 'What to write', key: 'hint', width: 90 },
  ];
  styleHeader(help.getRow(1));
  for (const column of IMPORT_COLUMNS) {
    help.addRow({
      column: column.header,
      needed: column.required ? 'Yes' : 'No',
      hint: column.hint,
    });
  }
  help.addRow({});
  for (const line of [
    `One row per SOP on the "${IMPORT_SHEET_NAME}" sheet, starting on row 2. Do not change the headings.`,
    'One SOP per client per warehouse, and one General SOP per warehouse.',
    'Each row is imported as its current version, with the status Active.',
    'To keep an older version for the record, add a row with Status Obsolete, its version number, the date it came into use and its file. It goes to the Obsolete SOPs library.',
    'A row whose SOP ID already exists is left unchanged, so the same file can be imported again safely.',
    'Upload the SOP files on the import page with exactly the names written in the File name column.',
    'Example: WH01 | Client | ABC | Alpha Co | | Inbound receiving | owner@example.com | 3 | 2026-01-15 | Clause 4 | Inbound receiving.pdf',
    `Warehouse codes: ${warehouseCodes.join(', ') || 'none yet'}.`,
    `At most ${IMPORT_MAX_ROWS} rows in one workbook.`,
  ]) {
    help.addRow({ column: line });
  }
  return toBuffer(workbook);
}

/** Text of a cell, whatever Excel stored: text, number, date, formula result or rich text. */
export function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    if ('richText' in value) return value.richText.map((part) => part.text).join('');
    if ('text' in value) return String(value.text);
    if ('error' in value) return '';
    return '';
  }
  return String(value).trim();
}

/** Reads the SOPs sheet. Throws ImportReadError when the file is not a workbook in the template layout. */
export async function readImportWorkbook(data: Buffer): Promise<ImportRawRow[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(data as unknown as ExcelJS.Buffer);
  } catch {
    throw new ImportReadError('The file could not be opened as an Excel workbook (.xlsx)');
  }
  const sheet = workbook.getWorksheet(IMPORT_SHEET_NAME) ?? workbook.worksheets[0];
  if (!sheet) throw new ImportReadError('The workbook has no sheets');

  const positions = new Map<ImportColumnKey, number>();
  sheet.getRow(1).eachCell((cell, columnNumber) => {
    const text = cellText(cell.value).toLowerCase();
    const column = IMPORT_COLUMNS.find((c) => c.header.toLowerCase() === text);
    if (column) positions.set(column.key, columnNumber);
  });
  const missing = IMPORT_COLUMNS.filter(
    (c) => !positions.has(c.key) && !('headingOptional' in c),
  ).map((c) => c.header);
  if (missing.length > 0) {
    throw new ImportReadError(
      `Row 1 of the "${sheet.name}" sheet is missing these headings: ${missing.join(', ')}. Start from the template`,
    );
  }

  const rows: ImportRawRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const values = Object.fromEntries(
      IMPORT_COLUMNS.map((c) => {
        const position = positions.get(c.key);
        return [c.key, position ? cellText(row.getCell(position).value) : ''];
      }),
    ) as Record<ImportColumnKey, string>;
    if (Object.values(values).every((v) => v === '')) return;
    rows.push({ rowNumber, ...values });
  });
  if (rows.length === 0)
    throw new ImportReadError('The workbook has no SOP rows below the headings');
  if (rows.length > IMPORT_MAX_ROWS) {
    throw new ImportReadError(
      `The workbook has ${rows.length} rows; split it into files of at most ${IMPORT_MAX_ROWS}`,
    );
  }
  return rows;
}

const LEVEL_TEXT = { ...SOP_LEVEL_LABELS, UNKNOWN: 'Not readable' };

/** The "Import error report": every problem with its row values, and the totals. */
export async function writeErrorReport(rows: ImportRawRow[], check: ImportCheck): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'DSS Operations Control Tower';
  const byRow = new Map(rows.map((row) => [row.rowNumber, row]));
  const headerOf = (key: string) =>
    IMPORT_COLUMNS.find((c) => c.key === key)?.header ?? 'Whole row';

  const errors = workbook.addWorksheet('Problems', { views: [{ state: 'frozen', ySplit: 1 }] });
  errors.columns = [
    { header: 'Row', key: 'row', width: 8 },
    { header: 'Column', key: 'column', width: 24 },
    { header: 'Kind', key: 'severity', width: 10 },
    { header: 'Problem', key: 'message', width: 70 },
    { header: 'Result', key: 'outcome', width: 12 },
    ...IMPORT_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: 18 })),
  ];
  styleHeader(errors.getRow(1));
  const outcomeText = { CREATE: 'Imported', UNCHANGED: 'Unchanged', REJECTED: 'Rejected' };
  for (const issue of check.issues) {
    const outcome = check.outcomes.get(issue.rowNumber);
    errors.addRow({
      row: issue.rowNumber,
      column: headerOf(issue.column),
      severity: issue.severity === 'ERROR' ? 'Error' : 'Warning',
      message: issue.message,
      outcome: outcome ? outcomeText[outcome] : '',
      ...byRow.get(issue.rowNumber),
    });
  }

  const summary = workbook.addWorksheet('Totals');
  writeTotals(summary, check.totals, LEVEL_TEXT);
  return toBuffer(workbook);
}

function writeTotals(
  sheet: ExcelJS.Worksheet,
  totals: ImportTotals,
  levelText: Record<string, string>,
): void {
  sheet.columns = [
    { header: 'Warehouse', key: 'warehouseCode', width: 14 },
    { header: 'Level', key: 'level', width: 22 },
    { header: 'Rows in', key: 'rowsIn', width: 10 },
    { header: 'To import', key: 'created', width: 12 },
    { header: 'Unchanged', key: 'unchanged', width: 12 },
    { header: 'Rejected', key: 'rejected', width: 10 },
  ];
  styleHeader(sheet.getRow(1));
  for (const line of totals.lines) sheet.addRow({ ...line, level: levelText[line.level] });
  const total = sheet.addRow({
    warehouseCode: 'Total',
    rowsIn: totals.rowsIn,
    created: totals.created,
    unchanged: totals.unchanged,
    rejected: totals.rejected,
  });
  total.font = { bold: true };
  sheet.addRow({});
  sheet.addRow({ warehouseCode: 'New clients', level: totals.newClients });
  sheet.addRow({ warehouseCode: 'New client and warehouse links', level: totals.newLinks });
  sheet.addRow({ warehouseCode: 'Rows with a file', level: totals.files });
  sheet.addRow({ warehouseCode: 'Warnings', level: totals.warnings });
}

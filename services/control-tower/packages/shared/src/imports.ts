import { z } from 'zod';
import { emailSchema } from './auth.js';
import { ALLOWED_EXTENSIONS, fileExtension } from './files.js';
import { clientCodeSchema, warehouseCodeSchema } from './reference.js';
import { sopCode, type SopLevel } from './sop.js';

/**
 * The controlled import of the existing SOP register (C-11, Step 5). A dry run checks
 * every row and changes nothing; the commit creates what is missing and is safe to run
 * again: a row whose SOP ID already exists is left unchanged.
 */

export const IMPORT_COLUMNS = [
  {
    key: 'warehouseCode',
    header: 'Warehouse code',
    required: true,
    hint: 'An existing warehouse, for example WH01',
  },
  {
    key: 'level',
    header: 'Level',
    required: true,
    hint: 'Client for a client SOP (WH01-ABC), General for the warehouse SOP (WH01-General)',
  },
  {
    key: 'clientCode',
    header: 'Client code',
    required: false,
    hint: 'Client SOPs only. 2 to 10 letters and digits. A new code creates the client',
  },
  {
    key: 'clientName',
    header: 'Client name',
    required: false,
    hint: 'Needed when the client is new. For an existing client the name in the system is kept',
  },
  {
    key: 'mbdOwnerEmail',
    header: 'MBD owner e-mail',
    required: false,
    hint: 'Optional, for a new client: an active user with the MBD member role',
  },
  {
    key: 'title',
    header: 'SOP title',
    required: true,
    hint: '3 to 200 characters, for example Inbound receiving',
  },
  {
    key: 'ownerEmail',
    header: 'SOP owner e-mail',
    required: true,
    hint: 'An active member of the DSS team',
  },
  {
    key: 'versionNo',
    header: 'Current version number',
    required: true,
    hint: 'The version in use today, 1 to 99. It is imported as the Active version. On an Obsolete row: the number of that older version',
  },
  {
    key: 'effectiveDate',
    header: 'Effective date',
    required: true,
    hint: 'The date the version came into use, as a date cell or YYYY-MM-DD; not in the future',
  },
  {
    key: 'status',
    header: 'Status',
    required: false,
    headingOptional: true,
    hint: 'Current, or leave empty, for the version in use today. Obsolete for an older version kept for the record: it needs its file, and the SOP needs its current version on another row or in the system',
  },
  {
    key: 'agreementClauseRef',
    header: 'Agreement clause',
    required: false,
    hint: 'Optional, up to 200 characters',
  },
  {
    key: 'fileName',
    header: 'File name',
    required: false,
    hint: 'Optional: the .pdf or .docx of the current version, uploaded with the import',
  },
] as const;

export type ImportColumnKey = (typeof IMPORT_COLUMNS)[number]['key'];

/** The values of one worksheet row, as text, with its row number in the workbook. */
export type ImportRawRow = { rowNumber: number } & Record<ImportColumnKey, string>;

export const IMPORT_MAX_ROWS = 2000;
export const IMPORT_SHEET_NAME = 'SOPs';
export const IMPORT_WORKBOOK_MAX_MB = 10;

export const IMPORT_STATUSES = [
  'DRY_RUN',
  'VALIDATED',
  'COMMITTING',
  'COMMITTED',
  'FAILED',
] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

export const IMPORT_STATUS_LABELS: Record<ImportStatus, string> = {
  DRY_RUN: 'Checking',
  VALIDATED: 'Checked',
  COMMITTING: 'Importing',
  COMMITTED: 'Imported',
  FAILED: 'Could not be read',
};

export type IssueSeverity = 'ERROR' | 'WARNING';

export interface ImportIssueDraft {
  rowNumber: number;
  column: ImportColumnKey | 'row';
  severity: IssueSeverity;
  message: string;
}

export type RowOutcome = 'CREATE' | 'UNCHANGED' | 'REJECTED';

/** A row that passed the checks, ready to be written by the commit. */
export interface PlannedSop {
  rowNumber: number;
  code: string;
  level: SopLevel;
  warehouseCode: string;
  clientCode: string | null;
  /** Set when the client does not exist yet and the commit creates it. */
  newClient: { name: string; mbdOwnerEmail: string | null } | null;
  /** The client exists but is not yet linked to the warehouse. */
  newLink: boolean;
  title: string;
  ownerEmail: string;
  versionNo: number;
  effectiveDate: string;
  agreementClauseRef: string | null;
  fileName: string | null;
  /**
   * An older version kept for the record (B-21): added as Obsolete to an SOP that exists or
   * is created by another row. Only the SOP ID, version, date and file are used.
   */
  obsolete: boolean;
}

export interface ReconciliationLine {
  warehouseCode: string;
  level: SopLevel | 'UNKNOWN';
  rowsIn: number;
  created: number;
  unchanged: number;
  rejected: number;
}

/** rowsIn = created + unchanged + rejected, overall and on every line. */
export interface ImportTotals {
  rowsIn: number;
  created: number;
  unchanged: number;
  rejected: number;
  warnings: number;
  newClients: number;
  newLinks: number;
  files: number;
  /** Older versions added as Obsolete. Missing on imports made before Obsolete rows existed. */
  oldVersions?: number;
  lines: ReconciliationLine[];
}

/** What the database holds today, looked up once per check. Codes are upper case, e-mails lower case. */
export interface ImportContext {
  warehouses: Map<string, { isActive: boolean }>;
  clients: Map<
    string,
    { name: string; isActive: boolean; mbdOwnerEmail: string | null; warehouseCodes: Set<string> }
  >;
  users: Map<string, { isActive: boolean; teamKey: string; roleKeys: string[] }>;
  existingSops: Map<
    string,
    {
      title: string;
      /** Every version number the SOP has, in any status. */
      versionNos: Set<number>;
      /** The Active version, if any: its number and effective day (YYYY-MM-DD). */
      active: { versionNo: number; effectiveDate: string | null } | null;
    }
  >;
  /** Uploaded file names, lower case. */
  fileNames: Set<string>;
  /** Today in Sri Lanka, YYYY-MM-DD. */
  today: string;
}

export interface ImportCheck {
  outcomes: Map<number, RowOutcome>;
  planned: PlannedSop[];
  issues: ImportIssueDraft[];
  totals: ImportTotals;
}

const LEVEL_WORDS: Record<string, SopLevel> = {
  client: 'CLIENT',
  general: 'WAREHOUSE',
  warehouse: 'WAREHOUSE',
};

const titleSchema = z
  .string()
  .trim()
  .min(3, 'Use 3 to 200 characters')
  .max(200, 'Use 3 to 200 characters');
const versionSchema = z.coerce
  .number({ message: 'Enter a whole number from 1 to 99' })
  .int('Enter a whole number from 1 to 99')
  .min(1, 'Enter a whole number from 1 to 99')
  .max(99, 'Enter a whole number from 1 to 99');
const dateSchema = z.iso.date({ message: 'Use a date cell or YYYY-MM-DD' });

function firstMessage(result: { success: false; error: z.ZodError }): string {
  return result.error.issues[0]?.message ?? 'Not valid';
}

/** A row marked Obsolete: an older version kept for the record (B-21). */
export function isObsoleteRow(row: Pick<ImportRawRow, 'status'>): boolean {
  return row.status.trim().toLowerCase() === 'obsolete';
}

/** The SOP level written in a row: Client, General (or Warehouse). */
export function levelFromText(text: string): SopLevel | null {
  return LEVEL_WORDS[text.trim().toLowerCase()] ?? null;
}

/**
 * Checks every row against the rules of the screens (A-32, A-35, A-37, C-09) and
 * against what the database holds. Pure: the dry run and the commit both call it, so
 * the commit can never write a row the dry run would have refused.
 */
export function checkImportRows(rows: ImportRawRow[], context: ImportContext): ImportCheck {
  const outcomes = new Map<number, RowOutcome>();
  const planned: PlannedSop[] = [];
  const issues: ImportIssueDraft[] = [];
  const seenCodes = new Map<string, number>();
  const seenFiles = new Map<string, number>();
  const newClients = new Map<string, { name: string; mbdOwnerEmail: string | null }>();
  const newLinks = new Set<string>();
  const lines = new Map<string, ReconciliationLine>();

  /** The reconciliation line of a row: its warehouse and level, as far as they can be read. */
  const lineFor = (row: ImportRawRow, warehouseCode: string | null, level: SopLevel | null) => {
    const lineKey = `${warehouseCode ?? (row.warehouseCode.trim().toUpperCase() || '(empty)')}|${level ?? 'UNKNOWN'}`;
    const line =
      lines.get(lineKey) ??
      lines
        .set(lineKey, {
          warehouseCode: lineKey.split('|')[0],
          level: level ?? 'UNKNOWN',
          rowsIn: 0,
          created: 0,
          unchanged: 0,
          rejected: 0,
        })
        .get(lineKey)!;
    line.rowsIn++;
    return line;
  };

  /** The warehouse, level, client and SOP ID of a row, with an error for each that is wrong. */
  const scopeOf = (
    row: ImportRawRow,
    error: (column: ImportColumnKey, message: string) => void,
  ) => {
    let warehouseCode: string | null = null;
    if (row.warehouseCode.trim()) {
      const parsed = warehouseCodeSchema.safeParse(row.warehouseCode);
      if (!parsed.success) error('warehouseCode', firstMessage(parsed));
      else if (!context.warehouses.get(parsed.data)) {
        error('warehouseCode', `Warehouse ${parsed.data} does not exist`);
      } else if (!context.warehouses.get(parsed.data)!.isActive) {
        error('warehouseCode', `Warehouse ${parsed.data} is switched off`);
      } else warehouseCode = parsed.data;
    }

    const level = row.level.trim() ? levelFromText(row.level) : null;
    if (row.level.trim() && !level) error('level', 'Write Client or General');

    let clientCode: string | null = null;
    if (level === 'CLIENT') {
      if (!row.clientCode.trim()) error('clientCode', 'A client SOP needs the client code');
      else {
        const parsed = clientCodeSchema.safeParse(row.clientCode);
        if (parsed.success) clientCode = parsed.data;
        else error('clientCode', firstMessage(parsed));
      }
    } else if (level === 'WAREHOUSE' && row.clientCode.trim()) {
      error('clientCode', 'A General SOP has no client; leave the client code empty');
    }

    const code =
      warehouseCode && level && (level === 'WAREHOUSE' || clientCode)
        ? sopCode(warehouseCode, clientCode)
        : null;
    return { warehouseCode, level, clientCode, code };
  };

  /** The file of a row: an uploaded .pdf or .docx used on no other row. */
  const checkFile = (
    fileName: string,
    error: (column: ImportColumnKey, message: string) => void,
  ) => {
    const key = fileName.toLowerCase();
    if (!ALLOWED_EXTENSIONS.SOP_DOCUMENT.includes(fileExtension(fileName))) {
      error('fileName', 'SOP documents must be .pdf or .docx');
    } else if (!context.fileNames.has(key)) {
      error('fileName', `${fileName} has not been uploaded with this import`);
    } else if (seenFiles.has(key)) {
      error('fileName', `${fileName} is already used on row ${seenFiles.get(key)}`);
    }
  };

  const obsoleteRows = rows.filter((row) => isObsoleteRow(row));
  for (const row of rows.filter((r) => !isObsoleteRow(r))) {
    const rowIssues: ImportIssueDraft[] = [];
    const error = (column: ImportIssueDraft['column'], message: string) =>
      rowIssues.push({ rowNumber: row.rowNumber, column, severity: 'ERROR', message });
    const warn = (column: ImportIssueDraft['column'], message: string) =>
      rowIssues.push({ rowNumber: row.rowNumber, column, severity: 'WARNING', message });

    for (const column of IMPORT_COLUMNS) {
      if (column.required && !row[column.key].trim())
        error(column.key, `${column.header} is empty`);
    }
    const status = row.status.trim().toLowerCase();
    if (status && status !== 'current') error('status', 'Write Current or Obsolete');

    const { warehouseCode, level, clientCode, code } = scopeOf(row, error);
    const line = lineFor(row, warehouseCode, level);

    if (code && seenCodes.has(code)) {
      error(
        'row',
        `${code} is already on row ${seenCodes.get(code)}; one SOP per client and warehouse`,
      );
    }

    const existing = code ? context.existingSops.get(code) : undefined;
    if (code && existing && rowIssues.every((i) => i.severity !== 'ERROR')) {
      seenCodes.set(code, row.rowNumber);
      if (existing.title.trim().toLowerCase() !== row.title.trim().toLowerCase()) {
        warn('title', `${code} already exists as "${existing.title}"; the row is left unchanged`);
      }
      outcomes.set(row.rowNumber, 'UNCHANGED');
      line.unchanged++;
      issues.push(...rowIssues);
      continue;
    }

    let newClient: PlannedSop['newClient'] = null;
    let newLink = false;
    if (level === 'CLIENT' && clientCode) {
      const client = context.clients.get(clientCode);
      const name = row.clientName.trim();
      if (client) {
        if (!client.isActive) error('clientCode', `Client ${clientCode} is switched off`);
        if (name && name.toLowerCase() !== client.name.toLowerCase()) {
          warn(
            'clientName',
            `Client ${clientCode} is "${client.name}" in the system; that name is kept`,
          );
        }
        const ownerText = row.mbdOwnerEmail.trim().toLowerCase();
        if (ownerText && ownerText !== client.mbdOwnerEmail) {
          warn(
            'mbdOwnerEmail',
            `The MBD owner of ${clientCode} is changed on the client page, not by the import`,
          );
        }
        if (warehouseCode && !client.warehouseCodes.has(warehouseCode)) newLink = true;
      } else {
        const earlier = newClients.get(clientCode);
        if (earlier) {
          if (name && name.toLowerCase() !== earlier.name.toLowerCase()) {
            warn(
              'clientName',
              `Client ${clientCode} is "${earlier.name}" on an earlier row; that name is used`,
            );
          }
          newClient = earlier;
        } else if (!name) {
          error('clientName', `Client ${clientCode} is new, so its name is needed`);
        } else if (name.length > 150) {
          error('clientName', 'Use at most 150 characters');
        } else {
          let mbdOwnerEmail: string | null = null;
          if (row.mbdOwnerEmail.trim()) {
            const parsed = emailSchema.safeParse(row.mbdOwnerEmail);
            const user = parsed.success ? context.users.get(parsed.data) : undefined;
            if (!parsed.success) error('mbdOwnerEmail', firstMessage(parsed));
            else if (!user?.isActive || !user.roleKeys.includes('MBD_MEMBER')) {
              error('mbdOwnerEmail', 'Not an active user with the MBD member role');
            } else mbdOwnerEmail = parsed.data;
          }
          newClient = { name, mbdOwnerEmail };
        }
        newLink = true;
      }
    }

    const title = row.title.trim() ? titleSchema.safeParse(row.title) : null;
    if (title && !title.success) error('title', firstMessage(title));

    let ownerEmail: string | null = null;
    if (row.ownerEmail.trim()) {
      const parsed = emailSchema.safeParse(row.ownerEmail);
      const user = parsed.success ? context.users.get(parsed.data) : undefined;
      if (!parsed.success) error('ownerEmail', firstMessage(parsed));
      else if (!user?.isActive || user.teamKey !== 'DSS') {
        error('ownerEmail', 'Not an active member of the DSS team');
      } else ownerEmail = parsed.data;
    }

    const version = row.versionNo.trim() ? versionSchema.safeParse(row.versionNo) : null;
    if (version && !version.success) error('versionNo', firstMessage(version));

    const effective = row.effectiveDate.trim()
      ? dateSchema.safeParse(row.effectiveDate.trim())
      : null;
    if (effective && !effective.success) error('effectiveDate', firstMessage(effective));
    else if (effective?.success && effective.data > context.today) {
      error('effectiveDate', 'The effective date is in the future');
    }

    const clause = row.agreementClauseRef.trim();
    if (clause.length > 200) error('agreementClauseRef', 'Use at most 200 characters');

    const fileName = row.fileName.trim();
    if (fileName) checkFile(fileName, error);

    issues.push(...rowIssues);
    if (rowIssues.some((i) => i.severity === 'ERROR')) {
      outcomes.set(row.rowNumber, 'REJECTED');
      line.rejected++;
      continue;
    }

    seenCodes.set(code!, row.rowNumber);
    if (fileName) seenFiles.set(fileName.toLowerCase(), row.rowNumber);
    if (newClient && clientCode) newClients.set(clientCode, newClient);
    if (newLink) newLinks.add(`${clientCode}@${warehouseCode}`);
    outcomes.set(row.rowNumber, 'CREATE');
    line.created++;
    planned.push({
      rowNumber: row.rowNumber,
      code: code!,
      level: level!,
      warehouseCode: warehouseCode!,
      clientCode,
      newClient,
      newLink,
      title: (title as { data: string }).data,
      ownerEmail: ownerEmail!,
      versionNo: (version as { data: number }).data,
      effectiveDate: (effective as { data: string }).data,
      agreementClauseRef: clause || null,
      fileName: fileName || null,
      obsolete: false,
    });
  }

  const seenVersions = new Map<string, number>();
  for (const row of obsoleteRows) {
    const rowIssues: ImportIssueDraft[] = [];
    const error = (column: ImportIssueDraft['column'], message: string) =>
      rowIssues.push({ rowNumber: row.rowNumber, column, severity: 'ERROR', message });

    for (const key of [
      'warehouseCode',
      'level',
      'versionNo',
      'effectiveDate',
      'fileName',
    ] as const) {
      if (!row[key].trim()) {
        const header =
          key === 'versionNo'
            ? 'Version number'
            : IMPORT_COLUMNS.find((c) => c.key === key)!.header;
        error(key, `${header} is empty; an Obsolete row needs it`);
      }
    }
    const { warehouseCode, level, clientCode, code } = scopeOf(row, error);
    const line = lineFor(row, warehouseCode, level);

    const existing = code ? context.existingSops.get(code) : undefined;
    const current = code ? planned.find((p) => p.code === code && !p.obsolete) : undefined;
    const currentVersion = current
      ? { versionNo: current.versionNo, effectiveDate: current.effectiveDate as string | null }
      : (existing?.active ?? null);
    if (code && !currentVersion) {
      error('row', `${code} has no current version on another row or in the system`);
    }

    const version = row.versionNo.trim() ? versionSchema.safeParse(row.versionNo) : null;
    if (version && !version.success) error('versionNo', firstMessage(version));
    const versionNo = version?.success ? version.data : null;
    if (versionNo !== null && currentVersion && versionNo >= currentVersion.versionNo) {
      error(
        'versionNo',
        `An Obsolete version must be older than the current version, ${currentVersion.versionNo}`,
      );
    }
    const versionKey = code && versionNo !== null ? `${code}-V${versionNo}` : null;
    if (versionKey && seenVersions.has(versionKey)) {
      error('row', `${versionKey} is already on row ${seenVersions.get(versionKey)}`);
    }

    const effective = row.effectiveDate.trim()
      ? dateSchema.safeParse(row.effectiveDate.trim())
      : null;
    if (effective && !effective.success) error('effectiveDate', firstMessage(effective));
    else if (
      effective?.success &&
      currentVersion?.effectiveDate &&
      effective.data >= currentVersion.effectiveDate
    ) {
      error('effectiveDate', 'An Obsolete version must have come into use before the current one');
    }

    const fileName = row.fileName.trim();
    if (fileName) checkFile(fileName, error);

    issues.push(...rowIssues);
    if (rowIssues.some((i) => i.severity === 'ERROR')) {
      outcomes.set(row.rowNumber, 'REJECTED');
      line.rejected++;
      continue;
    }
    seenVersions.set(versionKey!, row.rowNumber);
    if (existing?.versionNos.has(versionNo!)) {
      outcomes.set(row.rowNumber, 'UNCHANGED');
      line.unchanged++;
      continue;
    }
    seenFiles.set(fileName.toLowerCase(), row.rowNumber);
    outcomes.set(row.rowNumber, 'CREATE');
    line.created++;
    planned.push({
      rowNumber: row.rowNumber,
      code: code!,
      level: level!,
      warehouseCode: warehouseCode!,
      clientCode,
      newClient: null,
      newLink: false,
      title: existing?.title ?? current?.title ?? '',
      ownerEmail: '',
      versionNo: versionNo!,
      effectiveDate: (effective as { data: string }).data,
      agreementClauseRef: null,
      fileName,
      obsolete: true,
    });
  }
  issues.sort((a, b) => a.rowNumber - b.rowNumber);

  const sortedLines = [...lines.values()].sort(
    (a, b) => a.warehouseCode.localeCompare(b.warehouseCode) || a.level.localeCompare(b.level),
  );
  const count = (outcome: RowOutcome) => [...outcomes.values()].filter((o) => o === outcome).length;
  return {
    outcomes,
    planned,
    issues,
    totals: {
      rowsIn: rows.length,
      created: count('CREATE'),
      unchanged: count('UNCHANGED'),
      rejected: count('REJECTED'),
      warnings: issues.filter((i) => i.severity === 'WARNING').length,
      newClients: newClients.size,
      newLinks: newLinks.size,
      files: planned.filter((p) => p.fileName).length,
      oldVersions: planned.filter((p) => p.obsolete).length,
      lines: sortedLines,
    },
  };
}

/** True when every line and the whole adds up: rows in = created + unchanged + rejected. */
export function totalsBalance(totals: ImportTotals): boolean {
  const adds = (l: { rowsIn: number; created: number; unchanged: number; rejected: number }) =>
    l.rowsIn === l.created + l.unchanged + l.rejected;
  const lineSum = totals.lines.reduce((sum, l) => sum + l.rowsIn, 0);
  return adds(totals) && totals.lines.every(adds) && lineSum === totals.rowsIn;
}

export const signOffRequestSchema = z.strictObject({
  note: z.string().trim().max(1000).optional(),
});
export type SignOffRequest = z.infer<typeof signOffRequestSchema>;

export interface ImportIssueView {
  rowNumber: number;
  column: string;
  severity: IssueSeverity;
  message: string;
}

export interface ImportFileView {
  id: number;
  originalName: string;
  sizeBytes: number;
  uploadedAt: string;
  used: boolean;
}

export interface ImportBatchSummary {
  id: number;
  status: ImportStatus;
  workbookName: string;
  createdBy: string;
  createdAt: string;
  checkedAt: string | null;
  committedAt: string | null;
  signedOffAt: string | null;
  dryRun: ImportTotals | null;
  result: ImportTotals | null;
}

export interface ImportBatchDetail extends ImportBatchSummary {
  failureReason: string | null;
  /** Files were added after the last check, so it must run again before the commit. */
  needsRecheck: boolean;
  hasErrorReport: boolean;
  committedBy: string | null;
  signedOffBy: string | null;
  signOffNote: string | null;
  issues: ImportIssueView[];
  issueCount: number;
  files: ImportFileView[];
}

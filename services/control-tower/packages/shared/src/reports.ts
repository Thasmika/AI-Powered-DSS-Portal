import { z } from 'zod';
import { ROLE_KEYS, type RoleKey } from './access.js';
import { PERIODS, SOP_STATES } from './dashboard.js';
import { SOP_LEVELS } from './sop.js';
import { STAGE_TEAMS } from './workflow/definitions.js';

/**
 * The 17 outputs and their default export rights per role
 * (Decision Log section 3.2). The defaults are starting data: the seed copies
 * them into role_report_grants, and the DSS Manager or an administrator can
 * then give or remove any report for an individual user.
 */

export const REPORT_CATEGORIES = {
  OPERATIONAL: 'Operational list',
  MANAGEMENT: 'Management report',
  ADMINISTRATION: 'Administration',
} as const;

export interface ReportDefinition {
  key: string;
  name: string;
  category: (typeof REPORT_CATEGORIES)[keyof typeof REPORT_CATEGORIES];
  description: string;
  defaultRoles: readonly RoleKey[];
}

/**
 * Effective export rights (Step 2 guide section 8.4):
 *   effective = (role defaults for any of the person's roles) + GRANT rows - REVOKE rows
 * Inactive reports are never effective.
 */
export function computeEffectiveReports(input: {
  activeReportKeys: readonly string[];
  roleDefaultKeys: readonly string[];
  userOverrides: readonly { reportKey: string; effect: 'GRANT' | 'REVOKE' }[];
}): string[] {
  const result = new Set(input.roleDefaultKeys);
  for (const override of input.userOverrides) {
    if (override.effect === 'GRANT') result.add(override.reportKey);
    else result.delete(override.reportKey);
  }
  const active = new Set(input.activeReportKeys);
  return [...result].filter((key) => active.has(key)).sort();
}

const { ADMIN, DSS_MANAGER, DSS_MEMBER, MBD_MEMBER, OPS_MEMBER, REVIEWER } = ROLE_KEYS;
const { OPERATIONAL, MANAGEMENT, ADMINISTRATION } = REPORT_CATEGORIES;

export const REPORTS: readonly ReportDefinition[] = [
  {
    key: 'register',
    name: 'SOP register list',
    category: OPERATIONAL,
    description: 'Current position of every SOP',
    defaultRoles: [DSS_MEMBER, MBD_MEMBER, OPS_MEMBER, DSS_MANAGER, REVIEWER, ADMIN],
  },
  {
    key: 'mytasks',
    name: 'My Tasks / team queue',
    category: OPERATIONAL,
    description: 'Work a person or team must act on, overdue first',
    defaultRoles: [DSS_MEMBER, DSS_MANAGER],
  },
  {
    key: 'oversla',
    name: 'Over SLA list',
    category: OPERATIONAL,
    description: 'Stages past their due date',
    defaultRoles: [DSS_MEMBER, DSS_MANAGER, ADMIN],
  },
  {
    key: 'longwait',
    name: 'Long-waiting list',
    category: OPERATIONAL,
    description: 'Items open longer than the long-waiting threshold past SLA',
    defaultRoles: [DSS_MEMBER, DSS_MANAGER, ADMIN],
  },
  {
    key: 'drill',
    name: 'Warehouse-stage drill-down list',
    category: OPERATIONAL,
    description: 'SOPs behind one cell of the warehouse by stage heatmap',
    defaultRoles: [DSS_MEMBER, MBD_MEMBER, OPS_MEMBER, DSS_MANAGER, ADMIN],
  },
  {
    key: 'client',
    name: 'Client SOP list',
    category: OPERATIONAL,
    description: 'Every SOP for one client in one warehouse, with history',
    defaultRoles: [DSS_MEMBER, MBD_MEMBER, OPS_MEMBER, DSS_MANAGER, REVIEWER, ADMIN],
  },
  {
    key: 'addpending',
    name: 'Addendum pending list',
    category: OPERATIONAL,
    description: 'Active SOPs whose addendum is not yet complete',
    defaultRoles: [DSS_MEMBER, MBD_MEMBER, DSS_MANAGER, ADMIN],
  },
  {
    key: 'cycle',
    name: 'Cycle-time report',
    category: MANAGEMENT,
    description: 'Time from stage 1 start to completion, per version and per stage',
    defaultRoles: [DSS_MEMBER, DSS_MANAGER, ADMIN],
  },
  {
    key: 'slacomp',
    name: 'SLA compliance report',
    category: MANAGEMENT,
    description: 'Completed stages finished within SLA',
    defaultRoles: [DSS_MEMBER, DSS_MANAGER, ADMIN],
  },
  {
    key: 'coverage',
    name: 'SOP coverage report',
    category: MANAGEMENT,
    description: 'Client-warehouse relationships with at least one Active SOP',
    defaultRoles: [DSS_MEMBER, MBD_MEMBER, OPS_MEMBER, DSS_MANAGER, REVIEWER, ADMIN],
  },
  {
    key: 'aging',
    name: 'Aging report',
    category: MANAGEMENT,
    description: 'Open stages grouped by days in stage',
    defaultRoles: [DSS_MEMBER, DSS_MANAGER, ADMIN],
  },
  {
    key: 'firstpass',
    name: 'First-pass / rework report',
    category: MANAGEMENT,
    description: 'Versions published without rework',
    defaultRoles: [DSS_MEMBER, DSS_MANAGER, ADMIN],
  },
  {
    key: 'addlag',
    name: 'Addendum lag report',
    category: MANAGEMENT,
    description: 'Days between publication and addendum completion (client SOPs only)',
    defaultRoles: [DSS_MEMBER, MBD_MEMBER, OPS_MEMBER, DSS_MANAGER, ADMIN],
  },
  {
    key: 'weekly',
    name: 'Weekly management PDF',
    category: MANAGEMENT,
    description: 'Weekly snapshot of open, overdue and completed work',
    defaultRoles: [DSS_MEMBER, MBD_MEMBER, OPS_MEMBER, DSS_MANAGER, ADMIN],
  },
  {
    key: 'audit',
    name: 'Audit log export',
    category: ADMINISTRATION,
    description: 'Who changed what, when, with before and after values',
    defaultRoles: [DSS_MANAGER, ADMIN],
  },
  {
    key: 'importerr',
    name: 'Import error report',
    category: ADMINISTRATION,
    description: 'Rows that failed validation in an import',
    defaultRoles: [DSS_MEMBER, DSS_MANAGER, ADMIN],
  },
  {
    key: 'users',
    name: 'User and role access list',
    category: ADMINISTRATION,
    description: 'Who can access the system and with what scope',
    defaultRoles: [DSS_MANAGER, ADMIN],
  },
];

export function reportDefinition(key: string): ReportDefinition | undefined {
  return REPORTS.find((report) => report.key === key);
}

/**
 * Viewing is open within scope; the export rights control downloading only (section 3.2).
 * The administration outputs (audit log, import errors, user access) have no warehouse
 * scope to narrow them, so viewing them on screen needs the right as well.
 */
export function canViewReport(report: ReportDefinition, effectiveKeys: readonly string[]): boolean {
  return report.category !== ADMINISTRATION || effectiveKeys.includes(report.key);
}

export const REPORT_AUDIT_ACTIONS = { EXPORTED: 'REPORT_EXPORTED' } as const;

// ---------------------------------------------------------------------------
// Columns, filters and rows (Step 9)
// ---------------------------------------------------------------------------

export type ReportColumnType = 'text' | 'number' | 'date' | 'datetime' | 'percent' | 'boolean';

export interface ReportColumn {
  key: string;
  label: string;
  type?: ReportColumnType;
  /** The cell links to the SOP page, using the row's sopId. */
  linkToSop?: boolean;
}

export type ReportCell = string | number | boolean | null;
export type ReportRow = Record<string, ReportCell>;

const sop: ReportColumn = { key: 'sopCode', label: 'SOP ID', linkToSop: true };
const title: ReportColumn = { key: 'title', label: 'Title' };
const warehouse: ReportColumn = { key: 'warehouse', label: 'Warehouse' };
const client: ReportColumn = { key: 'client', label: 'Client' };
const stage: ReportColumn = { key: 'stage', label: 'Stage' };
const team: ReportColumn = { key: 'team', label: 'Team' };
const status: ReportColumn = { key: 'status', label: 'Stage status' };
const assignee: ReportColumn = { key: 'assignee', label: 'Assigned to' };
const version: ReportColumn = { key: 'version', label: 'Version' };
const due: ReportColumn = { key: 'dueAt', label: 'Due', type: 'datetime' };
const sla: ReportColumn = { key: 'sla', label: 'SLA' };
const inStage: ReportColumn = { key: 'daysInStage', label: 'Days in stage', type: 'number' };
const over: ReportColumn = { key: 'daysOverdue', label: 'SLA days over', type: 'number' };
const stageDays = [1, 2, 3, 4, 5, 6, 7].map((n): ReportColumn => ({
  key: `stage${n}Days`,
  label: `Stage ${n} days`,
  type: 'number',
}));

/** The columns of every report, in order. Rows may carry more keys, such as sopId for links. */
export const REPORT_COLUMNS: Record<string, readonly ReportColumn[]> = {
  register: [
    sop,
    title,
    { key: 'level', label: 'Level' },
    warehouse,
    client,
    { key: 'owner', label: 'SOP owner' },
    { key: 'activeVersion', label: 'Active version' },
    { key: 'openVersion', label: 'Version in work' },
    stage,
    team,
    status,
    assignee,
    due,
    sla,
    inStage,
    { key: 'updatedAt', label: 'Last change', type: 'datetime' },
  ],
  mytasks: [sop, title, stage, team, status, assignee, due, sla, over],
  oversla: [sop, title, warehouse, client, stage, team, assignee, due, over, inStage],
  longwait: [sop, title, warehouse, client, stage, team, status, assignee, due, over],
  drill: [sop, title, warehouse, client, stage, status, assignee, due, sla, inStage],
  client: [
    client,
    warehouse,
    sop,
    title,
    version,
    { key: 'documentStatus', label: 'Document status' },
    { key: 'effectiveAt', label: 'Effective', type: 'date' },
    { key: 'supersededBy', label: 'Superseded by' },
    { key: 'addendum', label: 'Addendum' },
    stage,
  ],
  addpending: [
    sop,
    title,
    warehouse,
    client,
    { key: 'mbdOwner', label: 'MBD owner' },
    version,
    { key: 'effectiveAt', label: 'Active since', type: 'date' },
    { key: 'daysPending', label: 'Days pending', type: 'number' },
    { key: 'stage7', label: 'Stage 7 status' },
  ],
  cycle: [
    sop,
    version,
    warehouse,
    client,
    { key: 'startedAt', label: 'Started', type: 'date' },
    { key: 'completedAt', label: 'Completed', type: 'date' },
    { key: 'cycleDays', label: 'Cycle days', type: 'number' },
    ...stageDays,
  ],
  slacomp: [
    sop,
    version,
    warehouse,
    stage,
    team,
    assignee,
    { key: 'startedAt', label: 'Started', type: 'datetime' },
    due,
    { key: 'completedAt', label: 'Completed', type: 'datetime' },
    { key: 'onTime', label: 'Within SLA', type: 'boolean' },
  ],
  coverage: [
    warehouse,
    client,
    sop,
    { key: 'activeVersion', label: 'Active version' },
    { key: 'covered', label: 'Covered', type: 'boolean' },
  ],
  aging: [
    sop,
    title,
    warehouse,
    client,
    stage,
    team,
    status,
    { key: 'startedAt', label: 'Stage started', type: 'datetime' },
    inStage,
    { key: 'bucket', label: 'Aging group' },
  ],
  firstpass: [
    sop,
    version,
    warehouse,
    { key: 'level', label: 'Level' },
    { key: 'publishedAt', label: 'Published', type: 'date' },
    { key: 'drafts', label: 'Drafts', type: 'number' },
    { key: 'returns', label: 'Returns', type: 'number' },
    { key: 'firstPass', label: 'First pass', type: 'boolean' },
  ],
  addlag: [
    sop,
    version,
    warehouse,
    client,
    { key: 'publishedAt', label: 'Published', type: 'date' },
    { key: 'addendumAt', label: 'Addendum done', type: 'date' },
    { key: 'lagDays', label: 'Lag days', type: 'number' },
  ],
  weekly: [
    { key: 'section', label: 'Section' },
    { key: 'item', label: 'Item' },
    { key: 'value', label: 'Value' },
  ],
  audit: [
    { key: 'occurredAt', label: 'When', type: 'datetime' },
    { key: 'actor', label: 'Who' },
    { key: 'action', label: 'Action' },
    { key: 'entityType', label: 'Record type' },
    { key: 'entityId', label: 'Record' },
    { key: 'ipAddress', label: 'IP address' },
    { key: 'before', label: 'Before' },
    { key: 'after', label: 'After' },
  ],
  importerr: [
    { key: 'batchId', label: 'Import', type: 'number' },
    { key: 'workbook', label: 'Workbook' },
    { key: 'batchStatus', label: 'Import status' },
    { key: 'rowNumber', label: 'Row', type: 'number' },
    { key: 'column', label: 'Column' },
    { key: 'severity', label: 'Severity' },
    { key: 'message', label: 'Problem' },
  ],
  users: [
    { key: 'fullName', label: 'Name' },
    { key: 'email', label: 'E-mail' },
    { key: 'team', label: 'Team' },
    { key: 'roles', label: 'Roles' },
    { key: 'warehouses', label: 'Warehouses' },
    { key: 'siteHeadOf', label: 'Site Head of' },
    { key: 'active', label: 'Active', type: 'boolean' },
    { key: 'lastLoginAt', label: 'Last sign-in', type: 'datetime' },
  ],
};

export const REPORT_FILTER_KEYS = [
  'warehouseId',
  'clientId',
  'teamKey',
  'stageNo',
  'level',
  'state',
  'period',
  'from',
  'to',
  'search',
  'action',
  'entityType',
  'batchId',
] as const;
export type ReportFilterKey = (typeof REPORT_FILTER_KEYS)[number];

/** The filters each report offers on screen. */
export const REPORT_FILTERS: Record<string, readonly ReportFilterKey[]> = {
  register: ['warehouseId', 'clientId', 'level', 'teamKey', 'stageNo', 'state', 'search'],
  mytasks: ['teamKey'],
  oversla: ['warehouseId', 'clientId', 'teamKey', 'stageNo'],
  longwait: ['warehouseId', 'clientId', 'teamKey', 'stageNo'],
  drill: ['warehouseId', 'stageNo', 'clientId', 'teamKey'],
  client: ['clientId', 'warehouseId'],
  addpending: ['warehouseId', 'clientId'],
  cycle: ['period', 'warehouseId', 'clientId'],
  slacomp: ['period', 'warehouseId', 'teamKey', 'stageNo'],
  coverage: ['warehouseId'],
  aging: ['warehouseId', 'clientId', 'teamKey', 'stageNo'],
  firstpass: ['period', 'warehouseId', 'level'],
  addlag: ['period', 'warehouseId', 'clientId'],
  weekly: ['warehouseId'],
  audit: ['from', 'to', 'action', 'entityType', 'search'],
  importerr: ['batchId'],
  users: ['search'],
};

const optionalId = z.coerce.number().int().positive().optional();
const optionalDay = z.iso.date({ message: 'Use the format YYYY-MM-DD' }).optional();
const word = z.string().trim().max(50).optional();

/** Every report filter. A report ignores the ones it does not offer. */
export const reportQuerySchema = z.strictObject({
  warehouseId: optionalId,
  clientId: optionalId,
  teamKey: z.enum(STAGE_TEAMS).optional(),
  stageNo: z.coerce.number().int().min(1).max(7).optional(),
  level: z.enum(SOP_LEVELS).optional(),
  state: z.enum(SOP_STATES).optional(),
  period: z.enum(PERIODS).optional(),
  from: optionalDay,
  to: optionalDay,
  search: z.string().trim().max(100).optional(),
  action: word,
  entityType: word,
  batchId: optionalId,
  assigneeUserId: optionalId,
});
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export const EXPORT_FORMATS = ['xlsx', 'csv', 'pdf'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const reportExportQuerySchema = reportQuerySchema.extend({
  format: z.enum(EXPORT_FORMATS, { error: 'Choose xlsx, csv or pdf' }),
});
export type ReportExportQuery = z.infer<typeof reportExportQuerySchema>;

/** PDF is the weekly management report only; every report exports to Excel and CSV (PLT-12). */
export function exportFormatsFor(key: string): ExportFormat[] {
  return key === 'weekly' ? ['pdf', 'xlsx', 'csv'] : ['xlsx', 'csv'];
}

/** History reports cover this period unless another is chosen. */
export const DEFAULT_REPORT_PERIOD = 'year';
/** The audit log shows this many days unless a from date is given. */
export const AUDIT_DEFAULT_DAYS = 30;

/** Rows shown on screen; the export holds up to REPORT_EXPORT_ROW_LIMIT. */
export const REPORT_VIEW_ROW_LIMIT = 2000;
export const REPORT_EXPORT_ROW_LIMIT = 50_000;

export interface ReportListItem {
  key: string;
  name: string;
  category: string;
  description: string;
  canView: boolean;
  canExport: boolean;
}

export interface ReportView {
  key: string;
  name: string;
  category: string;
  description: string;
  columns: readonly ReportColumn[];
  rows: ReportRow[];
  /** Rows matching the filters; more than rows.length when the screen limit applied. */
  total: number;
  summary: { label: string; value: string }[];
  filters: readonly ReportFilterKey[];
  canExport: boolean;
  formats: ExportFormat[];
}

/** A department-wide weekly PDF kept by the worker (reports.weeklyDay and reports.weeklyHour). */
export interface WeeklyArchiveItem {
  id: number;
  weekEnding: string;
  sizeBytes: number;
  generatedAt: string;
}

/** Who receives the weekly management PDF by e-mail and in-app notice (B-08). */
export interface WeeklyRecipientsView {
  /** Everyone with the DSS Manager role; always included. */
  managers: { id: number; fullName: string; email: string }[];
  /** People the administrator or DSS Manager added. */
  added: { id: number; fullName: string; email: string; addedBy: string; addedAt: string }[];
  /** Active people who can still be added. */
  candidates: { id: number; fullName: string; email: string; team: string }[];
}

export const weeklyRecipientRequestSchema = z.strictObject({
  userId: z.number().int().positive(),
});
export type WeeklyRecipientRequest = z.infer<typeof weeklyRecipientRequestSchema>;

export const WEEKLY_RECIPIENT_AUDIT_ACTIONS = {
  ADDED: 'WEEKLY_RECIPIENT_ADDED',
  REMOVED: 'WEEKLY_RECIPIENT_REMOVED',
} as const;

// ---------------------------------------------------------------------------
// Cell text for screens and exports (Sri Lanka time, C-14)
// ---------------------------------------------------------------------------

function colomboParts(value: string | Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(value));
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

/** A cell as plain text: dates as YYYY-MM-DD (and HH:mm), yes/no in words, empty for none. */
export function cellText(column: Pick<ReportColumn, 'type'>, value: ReportCell): string {
  if (value === null || value === undefined || value === '') return '';
  switch (column.type) {
    case 'date':
    case 'datetime': {
      const p = colomboParts(String(value));
      const date = `${p.year}-${p.month}-${p.day}`;
      return column.type === 'date' ? date : `${date} ${p.hour}:${p.minute}`;
    }
    case 'boolean':
      return value ? 'Yes' : 'No';
    case 'percent':
      return `${value}%`;
    default:
      return String(value);
  }
}

/**
 * Text a spreadsheet would run as a formula (=, +, -, @, tab or carriage return first) gets a
 * leading apostrophe, so an exported cell can never execute (CSV injection).
 */
export function safeSpreadsheetText(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

function csvField(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** RFC 4180 CSV with a header row and CRLF line ends. Numbers stay as numbers. */
export function toCsv(columns: readonly ReportColumn[], rows: readonly ReportRow[]): string {
  const lines = [columns.map((c) => csvField(c.label)).join(',')];
  for (const row of rows) {
    lines.push(
      columns
        .map((c) => {
          const value = row[c.key] ?? null;
          const text = cellText(c, value);
          return csvField(typeof value === 'number' ? text : safeSpreadsheetText(text));
        })
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** The download name, for example "Over SLA list 2026-11-17.xlsx". */
export function exportFileName(report: ReportDefinition, format: ExportFormat, now: Date): string {
  const p = colomboParts(now);
  return `${report.name.replace(/[\\/:*?"<>|]/g, '-')} ${p.year}-${p.month}-${p.day}.${format}`;
}

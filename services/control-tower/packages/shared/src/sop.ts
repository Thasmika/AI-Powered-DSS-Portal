import { z } from 'zod';
import type { FileKind, ScanStatus } from './files.js';
import type { SopStageSummary, WorkflowView } from './workflow/views.js';

/**
 * The SOP library (Step 4). One SOP per client per warehouse (WH01-ABC) and one
 * General SOP per warehouse (WH01-General), each with versions and drafts (A-01, A-32).
 */

export const SOP_LEVELS = ['WAREHOUSE', 'CLIENT'] as const;
export type SopLevel = (typeof SOP_LEVELS)[number];

export const SOP_LEVEL_LABELS: Record<SopLevel, string> = {
  WAREHOUSE: 'Warehouse (General)',
  CLIENT: 'Client',
};

/**
 * BRS 5.3 document status of a version. Only one ACTIVE version per SOP (BR-02).
 * CANCELLED: the workflow of a version that was never published was cancelled (A-05).
 */
export const DOCUMENT_STATUSES = [
  'DRAFT',
  'IN_APPROVAL',
  'ACTIVE',
  'OBSOLETE',
  'CANCELLED',
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  DRAFT: 'Draft',
  IN_APPROVAL: 'In approval',
  ACTIVE: 'Active',
  OBSOLETE: 'Obsolete',
  CANCELLED: 'Cancelled',
};

/** A version that is still being worked on. Only one may exist per SOP (A-25). */
export function isOpenStatus(status: DocumentStatus): boolean {
  return status === 'DRAFT' || status === 'IN_APPROVAL';
}

/** BR-03 reasons for a new version, plus the first version of a new SOP and imported versions. */
export const VERSION_REASONS = [
  'NEW_SOP',
  'CLIENT_REQUEST',
  'PROCESS_CHANGE',
  'AGREEMENT_CHANGE',
  'PERIODIC_REVIEW',
  'AUDIT_FINDING',
  'OTHER',
  'IMPORTED',
] as const;
export type VersionReason = (typeof VERSION_REASONS)[number];

export const VERSION_REASON_LABELS: Record<VersionReason, string> = {
  NEW_SOP: 'New SOP',
  CLIENT_REQUEST: 'Client request',
  PROCESS_CHANGE: 'Process change',
  AGREEMENT_CHANGE: 'Agreement change',
  PERIODIC_REVIEW: 'Periodic review',
  AUDIT_FINDING: 'Audit finding',
  OTHER: 'Other',
  IMPORTED: 'Imported',
};

/** The word used in General SOP IDs (WH01-General); never a client code (A-35). */
export const GENERAL_SOP_WORD = 'General';

export function sopCode(warehouseCode: string, clientCode: string | null): string {
  return `${warehouseCode}-${clientCode ?? GENERAL_SOP_WORD}`;
}

export function versionCode(code: string, versionNo: number): string {
  return `${code}-V${versionNo}`;
}

export function draftCode(code: string, versionNo: number, draftNo: number): string {
  return `${versionCode(code, versionNo)}-D${draftNo}`;
}

/**
 * Unique per SOP slot: "3:17" for client 17 at warehouse 3, "3:GENERAL" for the General SOP.
 * A plain unique index on (warehouse, client) would not work: MySQL allows many empty clients.
 */
export function sopScopeKey(warehouseId: number, clientId: number | null): string {
  return `${warehouseId}:${clientId ?? 'GENERAL'}`;
}

const idSchema = z.number().int().positive();
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null)
    .nullable()
    .optional();

export const createSopRequestSchema = z
  .strictObject({
    level: z.enum(SOP_LEVELS),
    warehouseId: idSchema,
    clientId: idSchema.nullable().default(null),
    title: z.string().trim().min(3, 'Enter a title of at least 3 characters').max(200),
    ownerUserId: idSchema,
    agreementClauseRef: optionalText(200),
  })
  .superRefine((body, ctx) => {
    if (body.level === 'CLIENT' && body.clientId === null) {
      ctx.addIssue({ code: 'custom', path: ['clientId'], message: 'Choose the client' });
    }
    if (body.level === 'WAREHOUSE' && body.clientId !== null) {
      ctx.addIssue({ code: 'custom', path: ['clientId'], message: 'A General SOP has no client' });
    }
  });
export type CreateSopRequest = z.infer<typeof createSopRequestSchema>;

export const updateSopRequestSchema = z
  .strictObject({
    title: z.string().trim().min(3, 'Enter a title of at least 3 characters').max(200),
    ownerUserId: idSchema,
    agreementClauseRef: optionalText(200),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change');
export type UpdateSopRequest = z.infer<typeof updateSopRequestSchema>;

const dateFilter = z.iso.date({ message: 'Use the format YYYY-MM-DD' }).optional();

/** FR-SOP-05. Stage, team and assignee filter the running workflow (Step 6). */
export const sopListQuerySchema = z.strictObject({
  search: z.string().trim().max(100).optional(),
  warehouseId: z.coerce.number().int().positive().optional(),
  clientId: z.coerce.number().int().positive().optional(),
  level: z.enum(SOP_LEVELS).optional(),
  documentStatus: z.enum(DOCUMENT_STATUSES).optional(),
  ownerUserId: z.coerce.number().int().positive().optional(),
  stageNo: z.coerce.number().int().min(1).max(7).optional(),
  teamKey: z.enum(['DSS', 'MBD', 'OPS']).optional(),
  assigneeUserId: z.coerce.number().int().positive().optional(),
  updatedFrom: dateFilter,
  updatedTo: dateFilter,
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(25),
  sort: z.enum(['code', 'title', 'updated']).default('code'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type SopListQuery = z.infer<typeof sopListQuerySchema>;

/** Step 4 uploads. Stage evidence and addendum files are uploaded from the stage actions (Step 7). */
export const UPLOAD_KINDS = ['SOP_DOCUMENT', 'REFERENCE'] as const;

export const uploadFileRequestSchema = z.strictObject({
  kind: z.enum(UPLOAD_KINDS),
});
export type UploadFileRequest = z.infer<typeof uploadFileRequestSchema>;

interface NamedRef {
  id: number;
  code: string;
  name: string;
}

export interface SopListItem {
  id: number;
  code: string;
  title: string;
  level: SopLevel;
  warehouse: NamedRef;
  client: NamedRef | null;
  owner: { id: number; fullName: string };
  /** The version people use now, if any. */
  activeVersion: { code: string; versionNo: number } | null;
  /** The version being worked on, if any. */
  openVersion: { code: string; versionNo: number; documentStatus: DocumentStatus } | null;
  /** The current stage of the running workflow, if any. */
  stage: SopStageSummary | null;
  updatedAt: string;
}

export interface SopListResponse {
  items: SopListItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** The Obsolete SOPs library: versions no longer in use, searchable like the register. */
export const obsoleteListQuerySchema = z.strictObject({
  search: z.string().trim().max(100).optional(),
  warehouseId: z.coerce.number().int().positive().optional(),
  clientId: z.coerce.number().int().positive().optional(),
  level: z.enum(SOP_LEVELS).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(25),
});
export type ObsoleteListQuery = z.infer<typeof obsoleteListQuerySchema>;

/** SYSTEM: replaced by a newer version in the system. IMPORTED: an older version added by import. */
export type ObsoleteSource = 'SYSTEM' | 'IMPORTED';

export interface ObsoleteVersionItem {
  id: number;
  code: string;
  versionNo: number;
  sop: { id: number; code: string; title: string; level: SopLevel };
  warehouse: NamedRef;
  client: NamedRef | null;
  effectiveAt: string | null;
  /** The day the next version took effect, if known. */
  obsoleteSince: string | null;
  source: ObsoleteSource;
  /** The final document of the version, if one was kept. */
  document: StoredFileView | null;
}

export interface ObsoleteListResponse {
  items: ObsoleteVersionItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface StoredFileView {
  id: number;
  kind: FileKind;
  originalName: string;
  sizeBytes: number;
  scanStatus: ScanStatus;
  isArchived: boolean;
  versionCode: string | null;
  draftCode: string | null;
  /** The stage this file is evidence for, if any. */
  stageNo: number | null;
  uploadedBy: string;
  uploadedAt: string;
  /** Set when the file was deleted after a backup; the record stays. */
  purgedAt: string | null;
}

export interface SopVersionView {
  id: number;
  code: string;
  versionNo: number;
  documentStatus: DocumentStatus;
  reason: VersionReason;
  reasonNote: string | null;
  effectiveAt: string | null;
  supersededBy: string | null;
  addendumPending: boolean;
  createdAt: string;
  drafts: { id: number; code: string; draftNo: number; createdAt: string }[];
}

export interface SopHistoryEntry {
  id: number;
  occurredAt: string;
  action: string;
  actor: string | null;
  detail: unknown;
}

export interface SopDetail extends SopListItem {
  agreementClauseRef: string | null;
  createdAt: string;
  versions: SopVersionView[];
  files: StoredFileView[];
  history: SopHistoryEntry[];
  /** The latest workflow of the SOP, running or ended. */
  workflow: WorkflowView | null;
  /** The person may start a workflow now (no workflow is running). */
  canStartWorkflow: boolean;
  /** The next workflow starts a new version (true) or works on the open first version (false). */
  startsNewVersion: boolean;
}

/**
 * Which files may be uploaded (C-09, FR-SOP-18). A file is accepted only when its
 * extension is allowed for its kind and its first bytes match that type, so a
 * renamed program cannot pass as a PDF. Programs are refused whatever their name.
 */

export const FILE_KINDS = [
  'SOP_DOCUMENT',
  'EVIDENCE',
  'ADDENDUM',
  'REFERENCE',
  'SIGNATURE',
] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export const FILE_KIND_LABELS: Record<FileKind, string> = {
  SOP_DOCUMENT: 'SOP document',
  EVIDENCE: 'Evidence',
  ADDENDUM: 'Addendum',
  REFERENCE: 'Reference file',
  SIGNATURE: 'Signature',
};

export const SCAN_STATUSES = ['PENDING', 'CLEAN', 'INFECTED', 'SKIPPED'] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

export const SCAN_STATUS_LABELS: Record<ScanStatus, string> = {
  PENDING: 'Virus check running',
  CLEAN: 'Checked, clean',
  INFECTED: 'Blocked: threat found',
  SKIPPED: 'Check switched off',
};

/** A file can be downloaded only after the virus check passed, or was switched off outside production. */
export function isDownloadable(status: ScanStatus): boolean {
  return status === 'CLEAN' || status === 'SKIPPED';
}

type Signature = 'PDF' | 'ZIP' | 'OLE' | 'PNG' | 'JPEG' | 'TEXT';

interface FileType {
  mimeType: string;
  signature: Signature;
}

export const FILE_TYPES: Record<string, FileType> = {
  pdf: { mimeType: 'application/pdf', signature: 'PDF' },
  docx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    signature: 'ZIP',
  },
  doc: { mimeType: 'application/msword', signature: 'OLE' },
  xlsx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    signature: 'ZIP',
  },
  xls: { mimeType: 'application/vnd.ms-excel', signature: 'OLE' },
  png: { mimeType: 'image/png', signature: 'PNG' },
  jpg: { mimeType: 'image/jpeg', signature: 'JPEG' },
  jpeg: { mimeType: 'image/jpeg', signature: 'JPEG' },
  msg: { mimeType: 'application/vnd.ms-outlook', signature: 'OLE' },
  eml: { mimeType: 'message/rfc822', signature: 'TEXT' },
};

const EVIDENCE_TYPES = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'png', 'jpg', 'jpeg', 'msg', 'eml'];

/**
 * SOP documents are PDF or Word only; a signature (C-04) is an image; everything else may
 * also be Excel, an image or an e-mail.
 */
export const ALLOWED_EXTENSIONS: Record<FileKind, readonly string[]> = {
  SOP_DOCUMENT: ['pdf', 'docx'],
  EVIDENCE: EVIDENCE_TYPES,
  ADDENDUM: EVIDENCE_TYPES,
  REFERENCE: EVIDENCE_TYPES,
  SIGNATURE: ['png', 'jpg', 'jpeg'],
};

/** PDFs and pictures open in the browser; other files can only be downloaded. */
export function opensInBrowser(name: string): boolean {
  return ['pdf', 'png', 'jpg', 'jpeg'].includes(fileExtension(name));
}

/** A signature is shown on the acknowledgement only and is never downloaded. */
export function isDownloadableKind(kind: FileKind): boolean {
  return kind !== 'SIGNATURE';
}

/** "a.b.PDF" gives "pdf"; a name without a dot gives "". */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function startsWith(head: Uint8Array, bytes: readonly number[]): boolean {
  return bytes.length <= head.length && bytes.every((byte, i) => head[i] === byte);
}

/** Windows programs start with "MZ", Linux programs with 0x7F "ELF". */
export function looksLikeProgram(head: Uint8Array): boolean {
  return startsWith(head, [0x4d, 0x5a]) || startsWith(head, [0x7f, 0x45, 0x4c, 0x46]);
}

function matchesSignature(head: Uint8Array, signature: Signature): boolean {
  switch (signature) {
    case 'PDF':
      return startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d]);
    case 'ZIP':
      return startsWith(head, [0x50, 0x4b, 0x03, 0x04]);
    case 'OLE':
      return startsWith(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case 'PNG':
      return startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'JPEG':
      return startsWith(head, [0xff, 0xd8, 0xff]);
    case 'TEXT':
      return !head.includes(0);
  }
}

export interface FileCandidate {
  name: string;
  size: number;
  /** At least the first 16 bytes; the whole file is fine. */
  head: Uint8Array;
}

/** fileProblem looks at no more than this many bytes. */
export const FILE_HEAD_BYTES = 512;

/** The reason a file is refused, or null when it may be stored. */
export function fileProblem(file: FileCandidate, kind: FileKind, maxSizeMb: number): string | null {
  const extension = fileExtension(file.name);
  const allowed = ALLOWED_EXTENSIONS[kind];
  if (file.size === 0) return 'The file is empty';
  if (file.size > maxSizeMb * 1024 * 1024) return `The file is larger than ${maxSizeMb} MB`;
  if (looksLikeProgram(file.head)) return 'Programs cannot be uploaded';
  if (!allowed.includes(extension)) {
    return `${FILE_KIND_LABELS[kind]} files must be ${allowed.map((e) => `.${e}`).join(', ')}`;
  }
  const type = FILE_TYPES[extension];
  if (!type || !matchesSignature(file.head.subarray(0, FILE_HEAD_BYTES), type.signature)) {
    return `The file content is not a real .${extension} file`;
  }
  return null;
}

export function mimeTypeOf(name: string): string {
  return FILE_TYPES[fileExtension(name)]?.mimeType ?? 'application/octet-stream';
}

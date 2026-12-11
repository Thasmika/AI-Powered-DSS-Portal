import { createHash } from 'node:crypto';
import { createReadStream, type ReadStream } from 'node:fs';
import { chmod, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * The file store on the server disk (C-12), laid out as in BRS 5.9:
 *
 *   SOP Library/<Warehouse>/_WH-Level SOPs/Current/<title>_v<n>...
 *   SOP Library/<Warehouse>/<Client name>/Current | Obsolete | Evidence/...
 *
 * Keys always use forward slashes and stay inside the root folder. Files are
 * never overwritten and never deleted; archiving moves a file and makes it read-only.
 */

export const LIBRARY_FOLDER = 'SOP Library';
export const WAREHOUSE_LEVEL_FOLDER = '_WH-Level SOPs';

export type LibraryArea = 'Current' | 'Obsolete' | 'Evidence';

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A safe single folder or file name: no slashes, no characters Windows refuses, at most 80 characters. */
export function safeSegment(value: string): string {
  const cleaned = value
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\p{Cc}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 80)
    .trim();
  if (!cleaned) return '_';
  return WINDOWS_RESERVED.test(cleaned) ? `_${cleaned}` : cleaned;
}

export interface SopFolderInput {
  warehouseCode: string;
  /** Empty for a warehouse-level (General) SOP. */
  clientName: string | null;
}

/** The folder of one SOP area, for example "SOP Library/WH01/Sample Client A/Current". */
export function sopFolder(input: SopFolderInput, area: LibraryArea): string {
  const owner = input.clientName === null ? WAREHOUSE_LEVEL_FOLDER : safeSegment(input.clientName);
  return [LIBRARY_FOLDER, safeSegment(input.warehouseCode), owner, area].join('/');
}

export interface SopDocumentName {
  title: string;
  versionNo: number;
  draftNo: number;
  extension: string;
}

/** "<title>_v2-d3.pdf" in Current (BRS 5.9 adds the draft so each upload keeps its own file). */
export function currentDocumentName(name: SopDocumentName): string {
  return `${safeSegment(name.title)}_v${name.versionNo}-d${name.draftNo}.${name.extension}`;
}

/** "<title>_v2-d3_2027-01-15.pdf" in Obsolete. */
export function obsoleteDocumentName(name: SopDocumentName, archivedOn: string): string {
  return `${safeSegment(name.title)}_v${name.versionNo}-d${name.draftNo}_${archivedOn}.${name.extension}`;
}

/** "Evidence/<title>_v2/<original name>". */
export function evidenceKey(
  folder: SopFolderInput,
  title: string,
  versionNo: number,
  originalName: string,
): string {
  return `${sopFolder(folder, 'Evidence')}/${safeSegment(title)}_v${versionNo}/${safeSegment(originalName)}`;
}

/**
 * Reads FILE_STORE_ROOT. Outside production it defaults to the git-ignored storage folder
 * of the project; the live server must name its secured folder (I-03).
 */
export function fileStoreRootFrom(
  value: string | undefined,
  appEnv: string | undefined,
  developmentDefault: string,
): string {
  const root = value?.trim();
  if (root) return path.resolve(root);
  if (appEnv === 'production') throw new Error('FILE_STORE_ROOT is required in production');
  return path.resolve(developmentDefault);
}

export function sha256Of(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** "a/b.pdf" with suffix 2 gives "a/b (2).pdf". */
function withSuffix(key: string, n: number): string {
  if (n === 1) return key;
  const slash = key.lastIndexOf('/');
  const dot = key.lastIndexOf('.');
  return dot > slash ? `${key.slice(0, dot)} (${n})${key.slice(dot)}` : `${key} (${n})`;
}

export class LocalFileStore {
  readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  /** The disk path of a key. Refuses any key that would leave the root folder. */
  absolutePath(key: string): string {
    const full = path.resolve(this.root, ...key.split('/'));
    if (full !== this.root && !full.startsWith(this.root + path.sep)) {
      throw new Error('File key is outside the file store');
    }
    return full;
  }

  /**
   * Writes a new file and returns the key it was stored under. An existing file is
   * never replaced: "name (2).pdf", "name (3).pdf" and so on are tried instead.
   */
  async save(key: string, data: Uint8Array): Promise<string> {
    for (let n = 1; n < 1000; n++) {
      const candidate = withSuffix(key, n);
      const full = this.absolutePath(candidate);
      await mkdir(path.dirname(full), { recursive: true });
      try {
        await writeFile(full, data, { flag: 'wx' });
        return candidate;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    throw new Error('Too many files with the same name');
  }

  read(key: string): ReadStream {
    return createReadStream(this.absolutePath(key));
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.absolutePath(key));
      return true;
    } catch {
      return false;
    }
  }

  /** The whole file, for small files such as an import workbook. */
  readAll(key: string): Promise<Buffer> {
    return readFile(this.absolutePath(key));
  }

  /** Moves a file without replacing one at the target (" (2)" is added instead). Returns the new key. */
  async move(from: string, to: string): Promise<string> {
    let n = 1;
    let target = to;
    while (await this.exists(target)) target = withSuffix(to, ++n);
    const full = this.absolutePath(target);
    await mkdir(path.dirname(full), { recursive: true });
    await rename(this.absolutePath(from), full);
    return target;
  }

  /** Moves a file to its archive place and makes it read-only (BR-10, BR-11). Returns the new key. */
  async archive(from: string, to: string): Promise<string> {
    const target = await this.move(from, to);
    await this.makeReadOnly(target);
    return target;
  }

  /** Makes a file read-only, for one moved into the Obsolete folder before its row was saved. */
  async makeReadOnly(key: string): Promise<void> {
    await chmod(this.absolutePath(key), 0o444);
  }

  /**
   * Only for a file whose database row was never saved (the upload failed half way).
   * Stored files are never removed.
   */
  async discardUnsaved(key: string): Promise<void> {
    await unlink(this.absolutePath(key)).catch(() => undefined);
  }

  /**
   * Deletes an archived file once its backup was downloaded (B-07). Only the backup-then-delete
   * step calls this. Returns false when the file was already gone.
   */
  async deleteAfterBackup(key: string): Promise<boolean> {
    const full = this.absolutePath(key);
    try {
      await chmod(full, 0o644);
      await unlink(full);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }
}

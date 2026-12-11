import type { Writable } from 'node:stream';
import archiver from 'archiver';
import type { LocalFileStore } from './file-store.js';

export interface BackupEntry {
  fileId: number;
  storageKey: string;
  originalName: string;
  sizeBytes: number;
  sha256: string;
  kind: string;
  sopCode: string;
  versionCode: string;
  uploadedAt: Date;
}

/** Windows and zip tools refuse these characters in a file name. */
function safeName(name: string): string {
  const safe = [...name]
    .map((c) => (c.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(c) ? '_' : c))
    .join('')
    .trim();
  return safe || 'file';
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Where a file goes inside the backup: SOP / version / "file id - name". */
export function backupPath(entry: BackupEntry): string {
  return `${safeName(entry.sopCode)}/${safeName(entry.versionCode)}/${entry.fileId} - ${safeName(entry.originalName)}`;
}

/**
 * Writes a zip of the files with a manifest.csv (B-07). Files already compressed (PDF, Word)
 * are stored as they are. A file missing from the store is listed in the manifest as missing.
 */
export async function writeFileBackup(
  store: LocalFileStore,
  entries: readonly BackupEntry[],
  output: Writable,
): Promise<void> {
  const zip = archiver('zip', { zlib: { level: 6 } });
  const done = new Promise<void>((resolve, reject) => {
    zip.on('error', reject);
    output.on('error', reject);
    output.on('close', resolve);
    output.on('finish', resolve);
  });
  zip.pipe(output);

  const lines = [
    [
      'File ID',
      'SOP',
      'Version',
      'Kind',
      'Original name',
      'Size (bytes)',
      'SHA-256',
      'Uploaded at (UTC)',
      'Path in backup',
      'In backup',
    ].join(','),
  ];
  for (const entry of entries) {
    const present = await store.exists(entry.storageKey);
    const path = backupPath(entry);
    if (present) {
      const data: archiver.ZipEntryData = { name: path, store: true };
      zip.file(store.absolutePath(entry.storageKey), data);
    }
    lines.push(
      [
        entry.fileId,
        entry.sopCode,
        entry.versionCode,
        entry.kind,
        entry.originalName,
        entry.sizeBytes,
        entry.sha256,
        entry.uploadedAt.toISOString(),
        path,
        present ? 'Yes' : 'No, missing from the file store',
      ]
        .map(csvCell)
        .join(','),
    );
  }
  zip.append(`\uFEFF${lines.join('\r\n')}\r\n`, { name: 'manifest.csv' });
  await zip.finalize();
  await done;
}

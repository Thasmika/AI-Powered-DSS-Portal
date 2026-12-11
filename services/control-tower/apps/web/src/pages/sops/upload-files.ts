import { FILE_HEAD_BYTES, FILE_SIZE_HARD_LIMIT_MB, type FileKind, fileProblem } from '@dss/shared';
import { apiUpload } from '../../api/client.ts';
import { toApiError } from '../../api/use-api.ts';

export interface UploadResult {
  uploaded: string[];
  failed: { name: string; message: string }[];
}

/**
 * Checks and uploads the chosen files one after another (the server takes one file per
 * request). A file that fails does not stop the others.
 */
export async function uploadEach(
  files: readonly File[],
  kind: FileKind,
  path: string,
  fields: Record<string, string> = {},
): Promise<UploadResult> {
  const result: UploadResult = { uploaded: [], failed: [] };
  for (const file of files) {
    const head = new Uint8Array(await file.slice(0, FILE_HEAD_BYTES).arrayBuffer());
    const problem = fileProblem(
      { name: file.name, size: file.size, head },
      kind,
      FILE_SIZE_HARD_LIMIT_MB,
    );
    if (problem) {
      result.failed.push({ name: file.name, message: problem });
      continue;
    }
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    form.append('file', file);
    try {
      await apiUpload(path, form);
      result.uploaded.push(file.name);
    } catch (caught) {
      result.failed.push({ name: file.name, message: toApiError(caught).message });
    }
  }
  return result;
}

/** "3 files added" or "Report.pdf added". */
export function uploadedText(names: readonly string[]): string {
  return names.length === 1 ? `${names[0]} added` : `${names.length} files added`;
}

/** One line per failed file, for the error box. */
export function failedText(failed: UploadResult['failed']): string {
  return failed.map((f) => `${f.name}: ${f.message}`).join('. ');
}

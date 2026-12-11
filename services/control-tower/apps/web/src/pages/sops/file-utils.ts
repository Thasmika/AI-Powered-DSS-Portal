import type { StoredFileView } from '@dss/shared';
import { API_BASE } from '../../api/base.ts';

export function fileUrl(sopId: number, fileId: number, mode: 'download' | 'view'): string {
  return `${API_BASE}/sops/${sopId}/files/${fileId}/${mode}`;
}

/** The newest file first. */
export function newestFirst(a: StoredFileView, b: StoredFileView): number {
  return b.uploadedAt.localeCompare(a.uploadedAt) || b.id - a.id;
}

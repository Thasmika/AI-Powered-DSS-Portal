import {
  isDownloadable,
  isDownloadableKind,
  opensInBrowser,
  type StoredFileView,
} from '@dss/shared';
import { formatDate } from '../../format.ts';
import { ScanStatusBadge } from './badges.tsx';
import { fileUrl } from './file-utils.ts';

/**
 * View (PDFs and pictures, in a new tab) and Download, once the virus check allows it.
 * The file name is part of each link text, so a list of links still reads well.
 */
export function FileLinks({ sopId, file }: { sopId: number; file: StoredFileView }) {
  if (file.purgedAt) {
    return (
      <span className="field-hint">Deleted after a backup on {formatDate(file.purgedAt)}</span>
    );
  }
  if (!isDownloadable(file.scanStatus)) return <ScanStatusBadge status={file.scanStatus} />;
  return (
    <span className="file-links">
      {opensInBrowser(file.originalName) && (
        <a href={fileUrl(sopId, file.id, 'view')} target="_blank" rel="noopener">
          View<span className="visually-hidden"> {file.originalName} (opens in a new tab)</span>
        </a>
      )}
      {isDownloadableKind(file.kind) && (
        <a href={fileUrl(sopId, file.id, 'download')}>
          Download<span className="visually-hidden"> {file.originalName}</span>
        </a>
      )}
    </span>
  );
}

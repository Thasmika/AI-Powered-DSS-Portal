import { IMPORT_STATUS_LABELS, type ImportStatus } from '@dss/shared';

const IMPORT_STATUS_CLASS: Record<ImportStatus, string> = {
  DRY_RUN: 'status-loading',
  VALIDATED: 'status-warn',
  COMMITTING: 'status-loading',
  COMMITTED: 'status-ok',
  FAILED: 'status-error',
};

export function ImportStatusBadge({ status }: { status: ImportStatus }) {
  return (
    <span className={`status ${IMPORT_STATUS_CLASS[status]}`}>{IMPORT_STATUS_LABELS[status]}</span>
  );
}

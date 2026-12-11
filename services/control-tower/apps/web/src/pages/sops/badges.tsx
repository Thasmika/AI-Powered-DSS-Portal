import {
  DOCUMENT_STATUS_LABELS,
  type DocumentStatus,
  SCAN_STATUS_LABELS,
  type ScanStatus,
  SLA_INDICATOR_LABELS,
  type SlaIndicator,
  STAGE_STATUS_LABELS,
  type StageStatus,
} from '@dss/shared';

const DOCUMENT_STATUS_CLASS: Record<DocumentStatus, string> = {
  DRAFT: 'status-muted',
  IN_APPROVAL: 'status-progress',
  ACTIVE: 'status-ok',
  OBSOLETE: 'status-loading',
  CANCELLED: 'status-muted',
};

export function DocumentStatusBadge({ status }: { status: DocumentStatus }) {
  return (
    <span className={`status ${DOCUMENT_STATUS_CLASS[status]}`}>
      {DOCUMENT_STATUS_LABELS[status]}
    </span>
  );
}

const SCAN_STATUS_CLASS: Record<ScanStatus, string> = {
  PENDING: 'status-loading',
  CLEAN: 'status-ok',
  INFECTED: 'status-error',
  SKIPPED: 'status-warn',
};

export function ScanStatusBadge({ status }: { status: ScanStatus }) {
  return (
    <span className={`status ${SCAN_STATUS_CLASS[status]}`}>{SCAN_STATUS_LABELS[status]}</span>
  );
}

const STAGE_STATUS_CLASS: Record<StageStatus, string> = {
  NOT_STARTED: 'status-muted',
  IN_PROGRESS: 'status-progress',
  AWAITING_INPUT: 'status-warn',
  REWORK_REQUIRED: 'status-error',
  ON_HOLD: 'status-warn',
  COMPLETED: 'status-ok',
  CANCELLED: 'status-muted',
  SKIPPED: 'status-muted',
};

export function StageStatusBadge({ status }: { status: StageStatus }) {
  return (
    <span className={`status ${STAGE_STATUS_CLASS[status]}`}>{STAGE_STATUS_LABELS[status]}</span>
  );
}

const SLA_CLASS: Record<SlaIndicator, string> = {
  ON_TRACK: 'status-ok',
  DUE_SOON: 'status-warn',
  OVER_SLA: 'status-error',
};

/** BRS 5.3 SLA indicator; empty for a closed stage. */
export function SlaBadge({ sla }: { sla: SlaIndicator | null }) {
  if (!sla) return null;
  return <span className={`status ${SLA_CLASS[sla]}`}>{SLA_INDICATOR_LABELS[sla]}</span>;
}

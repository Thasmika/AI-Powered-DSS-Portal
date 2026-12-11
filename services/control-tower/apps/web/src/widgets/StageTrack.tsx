import { STAGE_STATUS_LABELS, type SlaIndicator, type StageStatus } from '@dss/shared';
import { formatDateTime } from '../format.ts';
import { teamColor } from './colors.ts';

export interface TrackStation {
  stageNo: number;
  name: string;
  teamKey: string;
  /** Null when the stage has not started on this draft. */
  status: StageStatus | null;
  sla: SlaIndicator | null;
  dueAt: string | null;
  assignee: string | null;
}

type StationState = 'done' | 'current' | 'rework' | 'hold' | 'skipped' | 'cancelled' | 'todo';

function stateOf(station: TrackStation): StationState {
  switch (station.status) {
    case 'COMPLETED':
      return 'done';
    case 'IN_PROGRESS':
      return 'current';
    case 'AWAITING_INPUT':
    case 'ON_HOLD':
      return 'hold';
    case 'REWORK_REQUIRED':
      return 'rework';
    case 'SKIPPED':
      return 'skipped';
    case 'CANCELLED':
      return 'cancelled';
    default:
      return 'todo';
  }
}

function statusLine(station: TrackStation): string {
  if (!station.status) return 'Not started';
  const label = STAGE_STATUS_LABELS[station.status];
  if (station.sla === 'OVER_SLA') return `${label}, over SLA`;
  if (station.dueAt && (station.status === 'IN_PROGRESS' || station.status === 'AWAITING_INPUT')) {
    return `${label}, due ${formatDateTime(station.dueAt, '')}`;
  }
  return label;
}

/**
 * The seven stages as numbered stations on one line: the sequence is real, so the numbers
 * carry meaning. Each station says its state in words; the marker shape repeats it.
 */
export function StageTrack({
  stations,
  currentStageNo,
  label,
}: {
  stations: TrackStation[];
  currentStageNo: number | null;
  label: string;
}) {
  return (
    <ol className="stage-track" aria-label={label}>
      {stations.map((station) => {
        const state = stateOf(station);
        const current = station.stageNo === currentStageNo;
        const late = station.sla === 'OVER_SLA';
        return (
          <li
            key={station.stageNo}
            className={`station station-${state}${current ? ' station-is-current' : ''}${
              late ? ' station-late' : ''
            }`}
            aria-current={current ? 'step' : undefined}
          >
            <span className="station-marker" aria-hidden="true">
              {state === 'done' ? (
                <svg viewBox="0 0 16 16" width="14" height="14">
                  <path
                    d="M3.5 8.5 6.5 11.5 12.5 4.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : (
                station.stageNo
              )}
            </span>
            <span className="station-text">
              <span className="station-name">
                <span className="visually-hidden">Stage {station.stageNo}: </span>
                {station.name}
              </span>
              <span className="station-team">
                <span
                  className="station-team-mark"
                  style={{ background: teamColor(station.teamKey) }}
                  aria-hidden="true"
                />
                {station.teamKey}
                {station.assignee ? `, ${station.assignee}` : ''}
              </span>
              <span className="station-status">{statusLine(station)}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

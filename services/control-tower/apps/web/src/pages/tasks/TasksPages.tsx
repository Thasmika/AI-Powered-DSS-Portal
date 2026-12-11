import { type FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { AssigneeCandidate, StageTeam, TaskListView, TaskView } from '@dss/shared';
import { api, type ApiError } from '../../api/client.ts';
import { toApiError, useApi } from '../../api/use-api.ts';
import { FormMessage } from '../../components/Field.tsx';
import { formatDateTime } from '../../format.ts';
import { SlaBadge, StageStatusBadge } from '../sops/badges.tsx';

const TEAM_NAMES: Record<StageTeam, string> = { DSS: 'DSS', MBD: 'MBD', OPS: 'OPS' };

/** BRS 4 "My tasks": stages assigned to me or unassigned in my team, and reviews asked of me. */
export function MyTasksPage() {
  const { data, error, reload } = useApi<TaskListView>('/tasks/my');
  return (
    <section>
      <h1>My tasks</h1>
      <p className="field-hint">Overdue first, then by due date. Open the SOP to do the work.</p>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <TaskTable
        list={data}
        failed={Boolean(error)}
        showAssignee={false}
        onChanged={reload}
        emptyText="Nothing is waiting for you."
      />
    </section>
  );
}

/**
 * A team's open stages. The DSS Manager sees every team and reassigns DSS stages (B-14);
 * everyone else, team managers included, sees their own team and only reads.
 */
export function TeamQueuePage() {
  const [params, setParams] = useSearchParams();
  const team = params.get('team');
  const { data, error, reload } = useApi<TaskListView>(
    `/tasks/team${team ? `?team=${encodeURIComponent(team)}` : ''}`,
  );
  return (
    <section>
      <div className="page-header">
        <h1>Team queue{data?.teamKey ? `: ${TEAM_NAMES[data.teamKey]}` : ''}</h1>
      </div>
      {data && data.teams.length > 1 && (
        <div className="toolbar" role="group" aria-label="Team">
          {data.teams.map((key) => (
            <button
              key={key}
              type="button"
              className={key === data.teamKey ? 'button-secondary' : 'button-quiet'}
              aria-pressed={key === data.teamKey}
              onClick={() => setParams({ team: key })}
            >
              {TEAM_NAMES[key]}
            </button>
          ))}
        </div>
      )}
      {data && !data.canReassign && (
        <p className="field-hint">Read only. The DSS Manager reassigns tasks.</p>
      )}
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <TaskTable
        list={data}
        failed={Boolean(error)}
        showAssignee
        onChanged={reload}
        emptyText="This team has no open stages."
      />
    </section>
  );
}

function TaskTable({
  list,
  failed,
  showAssignee,
  onChanged,
  emptyText,
}: {
  list: TaskListView | undefined;
  failed: boolean;
  showAssignee: boolean;
  onChanged: () => void;
  emptyText: string;
}) {
  const [reassigning, setReassigning] = useState<number | null>(null);
  const columns = showAssignee ? 7 : 6;
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th scope="col">SOP</th>
          <th scope="col">Stage</th>
          <th scope="col">Status</th>
          <th scope="col">Due</th>
          <th scope="col">SLA</th>
          {showAssignee && <th scope="col">Assigned to</th>}
          <th scope="col">
            <span className="visually-hidden">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {list?.tasks.map((task) => (
          <TaskRow
            key={`${task.kind}-${task.stageTaskId}`}
            task={task}
            showAssignee={showAssignee}
            canReassign={list.canReassign && task.kind === 'STAGE' && task.teamKey === 'DSS'}
            open={reassigning === task.stageTaskId}
            onToggle={() =>
              setReassigning(reassigning === task.stageTaskId ? null : task.stageTaskId)
            }
            onDone={() => {
              setReassigning(null);
              onChanged();
            }}
            columns={columns}
          />
        ))}
        {!list && !failed && (
          <tr>
            <td colSpan={columns}>Loading…</td>
          </tr>
        )}
        {list?.tasks.length === 0 && (
          <tr>
            <td colSpan={columns}>{emptyText}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

function TaskRow({
  task,
  showAssignee,
  canReassign,
  open,
  onToggle,
  onDone,
  columns,
}: {
  task: TaskView;
  showAssignee: boolean;
  canReassign: boolean;
  open: boolean;
  onToggle: () => void;
  onDone: () => void;
  columns: number;
}) {
  return (
    <>
      <tr>
        <td>
          <Link to={task.link}>{task.sopCode}</Link>
          <div className="field-hint">{task.sopTitle}</div>
        </td>
        <td>
          {task.kind === 'REVIEW' ? task.stageName : `${task.stageNo}. ${task.stageName}`}
          <div className="field-hint">{task.teamKey}</div>
        </td>
        <td>
          <StageStatusBadge status={task.status} />
        </td>
        <td>{formatDateTime(task.dueAt, 'No due date')}</td>
        <td>
          <SlaBadge sla={task.sla} />
          {task.daysOverdue > 0 && (
            <div className="field-hint">
              {task.daysOverdue} SLA day{task.daysOverdue === 1 ? '' : 's'} over
            </div>
          )}
        </td>
        {showAssignee && <td>{task.assignee?.fullName ?? 'Nobody'}</td>}
        <td className="task-actions">
          <Link to={task.link} className="button-secondary">
            {task.kind === 'REVIEW' ? 'Review' : 'Open'}
          </Link>
          {canReassign && (
            <button type="button" className="button-quiet" onClick={onToggle} aria-expanded={open}>
              Reassign
            </button>
          )}
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={columns}>
            <ReassignForm task={task} onDone={onDone} onCancel={onToggle} />
          </td>
        </tr>
      )}
    </>
  );
}

function ReassignForm({
  task,
  onDone,
  onCancel,
}: {
  task: TaskView;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { data: people, error: loadError } = useApi<AssigneeCandidate[]>(
    `/tasks/${task.stageTaskId}/assignee-candidates`,
  );
  const [assignee, setAssignee] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api(`/tasks/${task.stageTaskId}/reassign`, {
        method: 'POST',
        body: { rowVersion: task.rowVersion, assigneeUserId: Number(assignee), reason },
      });
      onDone();
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setBusy(false);
    }
  }

  const others = (people ?? []).filter((p) => p.id !== task.assignee?.id);
  return (
    <form className="reassign-form" onSubmit={submit} noValidate>
      {loadError && <FormMessage kind="error">{loadError.message}</FormMessage>}
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <div className="field">
        <label htmlFor={`assignee-${task.stageTaskId}`}>New assignee</label>
        <select
          id={`assignee-${task.stageTaskId}`}
          value={assignee}
          onChange={(e) => setAssignee(e.target.value)}
        >
          <option value="">Choose a person</option>
          {others.map((p) => (
            <option key={p.id} value={p.id}>
              {p.fullName}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`reason-${task.stageTaskId}`}>Reason</label>
        <input
          id={`reason-${task.stageTaskId}`}
          value={reason}
          maxLength={1000}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={busy || !assignee || !reason}>
          {busy ? 'Saving…' : 'Reassign'}
        </button>
        <button type="button" className="button-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

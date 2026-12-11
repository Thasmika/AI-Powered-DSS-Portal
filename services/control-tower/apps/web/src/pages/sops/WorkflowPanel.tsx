import { type FormEvent, useRef, useState } from 'react';
import {
  type AvailableActionView,
  DATE_DETAIL_FIELDS,
  dateKeyOf,
  evidenceNeeded,
  type FileKind,
  isDownloadable,
  type SopDetail,
  STAGE_DETAIL_LABELS,
  type StageDetailField,
  type StageDetails,
  type StageTaskView,
  type StageTeam,
  START_REASONS,
  type StoredFileView,
  type StartWorkflowRequest,
  VERSION_REASON_LABELS,
  WORKFLOW_STATUS_LABELS,
  type WorkflowActionType,
  type WorkflowStageView,
  type WorkflowView,
} from '@dss/shared';
import { api } from '../../api/client.ts';
import { toApiError } from '../../api/use-api.ts';
import { useCurrentUser } from '../../auth/auth-context.ts';
import { FormMessage } from '../../components/Field.tsx';
import { formatDateTime } from '../../format.ts';
import { StageTrack } from '../../widgets/StageTrack.tsx';
import { SlaBadge, StageStatusBadge } from './badges.tsx';
import { FileLinks } from './FileLinks.tsx';
import { fileUrl, newestFirst } from './file-utils.ts';
import { ReviewPanel, SignatureForm } from './StagePanels.tsx';
import { failedText, uploadEach, uploadedText } from './upload-files.ts';

const TEAM_LABELS: Record<StageTeam, string> = {
  DSS: 'DSS',
  MBD: 'MBD (client owner)',
  OPS: 'OPS (Site Head)',
};

/** Past-tense names for the workflow history, including the stage 3 review events. */
const EVENT_LABELS: Record<string, string> = {
  STARTED: 'Workflow started',
  COMPLETE: 'Stage completed',
  RETURN: 'Sent back to stage 1',
  AWAIT_INPUT: 'Awaiting input',
  INPUT_RECEIVED: 'Input received',
  HOLD: 'Put on hold',
  RESUME: 'Resumed',
  SKIP: 'Stage skipped',
  REQUEST_CANCEL: 'Cancellation asked',
  APPROVE_CANCEL: 'Workflow cancelled',
  REJECT_CANCEL: 'Cancellation refused',
  REVIEWER_NOMINATED: 'Reviewers nominated',
  REVIEWER_REMOVED: 'Reviewer removed',
  REVIEW_RECORDED_OUTSIDE: 'Review given outside the system recorded',
  REVIEW_SUBMITTED: 'Review given',
  TASK_REASSIGNED: 'Stage reassigned',
};

/** The file kind the server gives an upload on this stage (WorkflowsService.stageFileTarget). */
function stageFileKind(stage: WorkflowStageView | undefined, general: boolean): FileKind {
  if (stage?.key === 'ADDENDUM') return 'ADDENDUM';
  if (stage?.key === 'VALIDATION' && general) return 'REFERENCE';
  return 'EVIDENCE';
}

function isGeneral(workflow: WorkflowView): boolean {
  return workflow.definition.key === 'SOP_GENERAL';
}

/** "Agreement reference: Clause 4.2", one line per recorded field. */
function DetailLines({ details }: { details: StageDetails | null }) {
  if (!details) return null;
  return (
    <>
      {(Object.entries(details) as [StageDetailField, string][]).map(([field, value]) => (
        <div key={field} className="field-hint">
          {STAGE_DETAIL_LABELS[field]}: {value}
        </div>
      ))}
    </>
  );
}

/**
 * The workflow of one SOP (FR-SOP-06 to FR-SOP-15): where it is, who has it, and the
 * actions this person may take. The server decides who may act; the buttons only
 * show what it allows.
 */
export function WorkflowPanel({
  sop,
  onChanged,
}: {
  sop: SopDetail;
  onChanged: (notice: string) => void;
}) {
  const workflow = sop.workflow;
  const running = workflow?.status === 'IN_PROGRESS';
  const completeActions = workflow?.actions.filter((a) => a.type === 'COMPLETE') ?? [];
  const otherActions = workflow?.actions.filter((a) => a.type !== 'COMPLETE') ?? [];
  const showReviews =
    workflow !== null &&
    (workflow.reviews.length > 0 ||
      workflow.review.canNominate ||
      workflow.review.myNominationId !== null);
  return (
    <section className="workflow-panel" aria-labelledby="workflow-heading">
      <h2 id="workflow-heading">Workflow</h2>
      {workflow ? (
        <WorkflowSummary workflow={workflow} />
      ) : (
        <p>No workflow has run for this SOP yet.</p>
      )}
      {workflow && (
        <StageTrack
          label={`Stages of draft ${workflow.draftCode}`}
          currentStageNo={running ? workflow.currentStageNo : null}
          stations={workflow.stages.map((stage) => ({
            stageNo: stage.stageNo,
            name: stage.name,
            teamKey: stage.teamKey,
            status: stage.task?.status ?? null,
            sla: stage.task?.sla ?? null,
            dueAt: stage.task?.dueAt ?? null,
            assignee: stage.task?.assignee?.fullName ?? null,
          }))}
        />
      )}
      {(running || sop.canStartWorkflow) && (
        <p className="mobile-only form-message form-message-info">
          This screen shows the status only. To work on a stage, use a computer.
        </p>
      )}
      {!running && sop.canStartWorkflow && (
        <div className="desktop-only">
          <StartForm sop={sop} onStarted={onChanged} />
        </div>
      )}
      {workflow && (
        <>
          <StagesTable sop={sop} workflow={workflow} />
          {showReviews && (
            <div className="desktop-only">
              <ReviewPanel key={`r${workflow.rowVersion}`} workflow={workflow} onDone={onChanged} />
            </div>
          )}
          {running && completeActions.length > 0 && (
            <div className="desktop-only">
              <StageWork
                sop={sop}
                workflow={workflow}
                actions={completeActions}
                onDone={onChanged}
              />
            </div>
          )}
          {running && otherActions.length > 0 && (
            <details className="card card-wide other-actions desktop-only">
              <summary>Other actions: {otherActions.map((a) => a.label).join(', ')}</summary>
              <ActionForm
                key={workflow.rowVersion}
                workflow={workflow}
                actions={otherActions}
                onDone={onChanged}
              />
            </details>
          )}
          <WorkflowHistory workflow={workflow} />
        </>
      )}
    </section>
  );
}

/** The files added on one stage of the current draft, newest first; signatures are shown apart. */
function stageFiles(sop: SopDetail, workflow: WorkflowView, stageNo: number): StoredFileView[] {
  return sop.files
    .filter(
      (f) => f.stageNo === stageNo && f.draftCode === workflow.draftCode && f.kind !== 'SIGNATURE',
    )
    .sort(newestFirst);
}

function signatureOf(sop: SopDetail, workflow: WorkflowView, stageNo: number) {
  return (
    sop.files
      .filter(
        (f) =>
          f.stageNo === stageNo && f.draftCode === workflow.draftCode && f.kind === 'SIGNATURE',
      )
      .sort(newestFirst)[0] ?? null
  );
}

/**
 * The work on the current stage, in the order it is done: what the stage needs, its files,
 * the optional signature on stage 5, then the result and "Complete" last.
 */
function StageWork({
  sop,
  workflow,
  actions,
  onDone,
}: {
  sop: SopDetail;
  workflow: WorkflowView;
  actions: AvailableActionView[];
  onDone: (notice: string) => void;
}) {
  const stage = workflow.stages.find((s) => s.stageNo === workflow.currentStageNo);
  if (!stage) return null;
  const withFiles = stage.key !== 'PUBLISH';
  const withSignature = stage.key === 'SITE_ACKNOWLEDGEMENT';
  const files = stageFiles(sop, workflow, stage.stageNo);
  const signature = withSignature ? signatureOf(sop, workflow, stage.stageNo) : null;
  let step = 0;
  return (
    <section className="card card-wide stage-work" aria-labelledby="stage-work-heading">
      <h3 id="stage-work-heading">
        Stage {stage.stageNo}: {stage.name}
      </h3>
      <p className="field-hint">{stage.evidence}</p>
      <ol className="stage-steps">
        {withFiles && (
          <li>
            <h4>
              <span className="stage-step-no">{++step}</span> {stageFileHeading(stage, workflow)}
            </h4>
            {files.length > 0 ? (
              <ul className="file-list">
                {files.map((f) => (
                  <li key={f.id}>
                    {f.originalName} <FileLinks sopId={sop.id} file={f} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="field-hint">No files on this stage yet.</p>
            )}
            <StageFileForm workflow={workflow} onUploaded={onDone} />
          </li>
        )}
        {withSignature && (
          <li>
            <h4>
              <span className="stage-step-no">{++step}</span> Signature (optional)
            </h4>
            {signature ? (
              <p>
                A signature is added.{' '}
                <SignatureButton sopId={sop.id} file={signature} task={stage.task} />
              </p>
            ) : (
              <SignatureForm workflowId={workflow.id} onUploaded={onDone} />
            )}
          </li>
        )}
        <li>
          <h4>
            <span className="stage-step-no">{++step}</span> Record the result and complete
          </h4>
          <ActionForm
            key={workflow.rowVersion}
            workflow={workflow}
            actions={actions}
            onDone={onDone}
          />
        </li>
      </ol>
    </section>
  );
}

function stageFileHeading(stage: WorkflowStageView, workflow: WorkflowView): string {
  const kind = stageFileKind(stage, isGeneral(workflow));
  if (kind === 'REFERENCE') return 'Reference files';
  if (kind === 'ADDENDUM') return 'Addendum files';
  return 'Evidence files';
}

/** Opens the acknowledgement record with the signature picture. The picture is not downloadable. */
function SignatureButton({
  sopId,
  file,
  task,
}: {
  sopId: number;
  file: StoredFileView;
  task: StageTaskView | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const purged = Boolean(file.purgedAt);
  const ready = !purged && isDownloadable(file.scanStatus);
  return (
    <>
      <button
        type="button"
        className="button-link-inline"
        disabled={!ready && !purged}
        onClick={() => dialog.current?.showModal()}
      >
        {purged
          ? 'View the acknowledgement'
          : ready
            ? 'View the signature'
            : 'Signature: virus check pending'}
      </button>
      <dialog ref={dialog} className="dialog" aria-labelledby={`signature-${file.id}`}>
        <h2 id={`signature-${file.id}`}>Site acknowledgement</h2>
        <dl className="details">
          <dt>Acknowledged by</dt>
          <dd>{task?.details?.acknowledgedName ?? task?.completedBy ?? 'Not yet recorded'}</dd>
          <dt>Date</dt>
          <dd>{task?.details?.acknowledgedOn ?? 'Not yet recorded'}</dd>
          {task?.comment && (
            <>
              <dt>Comment</dt>
              <dd>{task.comment}</dd>
            </>
          )}
        </dl>
        {purged && <p className="field-hint">The signature picture was deleted after a backup.</p>}
        {ready && (
          <img
            className="signature-image"
            src={fileUrl(sopId, file.id, 'view')}
            alt={`Signature of ${task?.details?.acknowledgedName ?? 'the Site Head'}`}
            draggable={false}
            onContextMenu={(e) => e.preventDefault()}
          />
        )}
        <div className="dialog-actions">
          <button
            type="button"
            className="button-secondary"
            onClick={() => dialog.current?.close()}
          >
            Close
          </button>
        </div>
      </dialog>
    </>
  );
}

function WorkflowSummary({ workflow }: { workflow: WorkflowView }) {
  return (
    <>
      <dl className="details">
        <dt>Version</dt>
        <dd>
          {workflow.versionCode} ({VERSION_REASON_LABELS[workflow.reason]})
        </dd>
        <dt>Current draft</dt>
        <dd>{workflow.draftCode}</dd>
        <dt>Status</dt>
        <dd>{WORKFLOW_STATUS_LABELS[workflow.status]}</dd>
        <dt>Started</dt>
        <dd>
          {formatDateTime(workflow.startedAt)} by {workflow.startedBy}
        </dd>
        {workflow.completedAt && (
          <>
            <dt>Completed</dt>
            <dd>{formatDateTime(workflow.completedAt)}</dd>
          </>
        )}
        {workflow.cancelledAt && (
          <>
            <dt>Cancelled</dt>
            <dd>{formatDateTime(workflow.cancelledAt)}</dd>
          </>
        )}
        <dt>Workflow rules</dt>
        <dd>
          {workflow.definition.key === 'SOP_CLIENT' ? 'Client SOP' : 'General SOP'}, version{' '}
          {workflow.definition.version} (kept from the start)
        </dd>
      </dl>
      {workflow.cancelRequest && (
        <FormMessage kind="info">
          {workflow.cancelRequest.by} asked to cancel this workflow on{' '}
          {formatDateTime(workflow.cancelRequest.at)}: {workflow.cancelRequest.reason}. Work is
          paused until the DSS Manager decides.
        </FormMessage>
      )}
    </>
  );
}

function StagesTable({ sop, workflow }: { sop: SopDetail; workflow: WorkflowView }) {
  return (
    <table className="data-table">
      <caption className="visually-hidden">Stages of draft {workflow.draftCode}</caption>
      <thead>
        <tr>
          <th scope="col">Stage</th>
          <th scope="col">Team</th>
          <th scope="col">Status</th>
          <th scope="col">Assigned to</th>
          <th scope="col">Due</th>
          <th scope="col">Result</th>
        </tr>
      </thead>
      <tbody>
        {workflow.stages.map((stage) => {
          const task = stage.task;
          const current = stage.stageNo === workflow.currentStageNo;
          const signature =
            stage.key === 'SITE_ACKNOWLEDGEMENT' ? signatureOf(sop, workflow, stage.stageNo) : null;
          return (
            <tr key={stage.stageNo} className={current ? 'current-row' : undefined}>
              <td>
                {stage.stageNo}. {stage.name}
                <div className="field-hint">
                  {stage.slaDays} SLA days. {stage.evidence}
                </div>
              </td>
              <td>{TEAM_LABELS[stage.teamKey]}</td>
              <td>
                {task ? <StageStatusBadge status={task.status} /> : 'Not started'}{' '}
                {task && <SlaBadge sla={task.sla} />}
              </td>
              <td>{task?.assignee?.fullName ?? (task ? 'Nobody yet' : '')}</td>
              <td>{task ? formatDateTime(task.dueAt, '') : ''}</td>
              <td>
                {task?.outcomeLabel ?? ''}
                {task?.comment && <div className="field-hint">{task.comment}</div>}
                <DetailLines details={task?.details ?? null} />
                {signature && (
                  <div className="field-hint">
                    Signed. <SignatureButton sopId={sop.id} file={signature} task={task} />
                  </div>
                )}
                {task?.completedBy && (
                  <div className="field-hint">
                    {task.completedBy}, {formatDateTime(task.completedAt)}
                  </div>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function StartForm({ sop, onStarted }: { sop: SopDetail; onStarted: (notice: string) => void }) {
  const needsReason = sop.startsNewVersion && sop.activeVersion !== null;
  const [reason, setReason] = useState<StartWorkflowRequest['reason'] | ''>('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (needsReason && !reason) {
      setError('Choose why a new version is needed');
      return;
    }
    const body: StartWorkflowRequest = needsReason
      ? { reason: reason || undefined, reasonNote: note.trim() || undefined }
      : {};
    setBusy(true);
    setError(null);
    try {
      const started = await api<WorkflowView>(`/sops/${sop.id}/workflow`, {
        method: 'POST',
        body,
      });
      onStarted(`Workflow started for ${started.versionCode}. Stage 1 is with the SOP owner.`);
    } catch (caught) {
      setError(toApiError(caught).message);
      setBusy(false);
    }
  }

  return (
    <form className="card card-wide" onSubmit={submit} noValidate>
      <h3>{sop.startsNewVersion ? 'Start a new version' : 'Start the workflow'}</h3>
      <p>
        {sop.startsNewVersion
          ? 'A new version starts with draft 1. The Active version stays in use until the new one is published.'
          : `The workflow runs on ${sop.openVersion?.code ?? 'the open version'}.`}
      </p>
      {error && <FormMessage kind="error">{error}</FormMessage>}
      {needsReason && (
        <>
          <div className="field">
            <label htmlFor="start-reason">Reason for the new version</label>
            <select
              id="start-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as StartWorkflowRequest['reason'])}
            >
              <option value="">Choose a reason</option>
              {START_REASONS.map((r) => (
                <option key={r} value={r}>
                  {VERSION_REASON_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="start-note">Note (optional)</label>
            <textarea
              id="start-note"
              rows={2}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </>
      )}
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? 'Starting…' : 'Start the workflow'}
        </button>
      </div>
    </form>
  );
}

function ActionForm({
  workflow,
  actions,
  onDone,
}: {
  workflow: WorkflowView;
  actions: AvailableActionView[];
  onDone: (notice: string) => void;
}) {
  const [type, setType] = useState<WorkflowActionType>(actions[0].type);
  const action = actions.find((a) => a.type === type) ?? actions[0];
  const [outcome, setOutcome] = useState(action.outcomes[0]?.key ?? '');
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<{ message: string; stale: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const chosen = action.outcomes.find((o) => o.key === outcome);
  const stage = workflow.stages.find((s) => s.stageNo === workflow.currentStageNo);
  const me = useCurrentUser();
  const fields = stage?.detailFields ?? [];
  const [today] = useState(() => dateKeyOf(new Date()));
  const [details, setDetails] = useState<StageDetails>(() => {
    const start: StageDetails = {};
    for (const field of fields) {
      if (DATE_DETAIL_FIELDS.includes(field)) start[field] = today;
      if (field === 'acknowledgedName') start[field] = me.fullName;
    }
    return start;
  });
  const evidence =
    stage && chosen ? evidenceNeeded(stage.key, chosen.key, isGeneral(workflow)) : null;

  function choose(next: WorkflowActionType) {
    setType(next);
    const found = actions.find((a) => a.type === next);
    setOutcome(found?.outcomes[0]?.key ?? '');
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (action.needsReason && !reason.trim()) {
      setError({ message: 'Give a reason', stale: false });
      return;
    }
    if (chosen?.needsComment && !comment.trim()) {
      setError({ message: `"${chosen.label}" needs a comment`, stale: false });
      return;
    }
    const missing = type === 'COMPLETE' && fields.find((f) => !details[f]?.trim());
    if (missing) {
      setError({ message: `Fill in "${STAGE_DETAIL_LABELS[missing]}"`, stale: false });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api<WorkflowView>(`/workflows/${workflow.id}/actions`, {
        method: 'POST',
        body: {
          rowVersion: workflow.rowVersion,
          type,
          outcome: type === 'COMPLETE' ? outcome : undefined,
          reason: action.needsReason ? reason : undefined,
          comment: comment.trim() || undefined,
          details: type === 'COMPLETE' && fields.length > 0 ? details : undefined,
        },
      });
      onDone(
        type === 'COMPLETE' && chosen
          ? `${stage?.name}: ${chosen.label}.`
          : `${action.label}: done.`,
      );
    } catch (caught) {
      const failure = toApiError(caught);
      setError({ message: failure.message, stale: failure.status === 409 });
      setBusy(false);
    }
  }

  return (
    <form className="action-form" onSubmit={submit} noValidate>
      {error && (
        <FormMessage kind="error">
          {error.message}
          {error.stale && (
            <>
              {' '}
              <button type="button" className="button-secondary" onClick={() => onDone('')}>
                Reload
              </button>
            </>
          )}
        </FormMessage>
      )}
      {actions.length > 1 && (
        <div className="field">
          <label htmlFor="workflow-action">Action</label>
          <select
            id="workflow-action"
            value={type}
            onChange={(e) => choose(e.target.value as WorkflowActionType)}
          >
            {actions.map((a) => (
              <option key={a.type} value={a.type}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {type === 'COMPLETE' && (
        <div className="field">
          <label htmlFor="workflow-outcome">Result</label>
          <select
            id="workflow-outcome"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value)}
          >
            {action.outcomes.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
          {chosen?.returns && (
            <div className="field-hint">This sends the SOP back to stage 1 as a new draft.</div>
          )}
          {chosen?.needsDocument && (
            <div className="field-hint">Upload the SOP document of this draft first.</div>
          )}
          {evidence && <div className="field-hint">{evidence}, in the files above.</div>}
        </div>
      )}
      {type === 'COMPLETE' &&
        fields.map((field) => {
          const isDate = DATE_DETAIL_FIELDS.includes(field);
          return (
            <div className="field" key={field}>
              <label htmlFor={`detail-${field}`}>{STAGE_DETAIL_LABELS[field]}</label>
              <input
                id={`detail-${field}`}
                type={isDate ? 'date' : 'text'}
                maxLength={isDate ? undefined : 200}
                max={isDate ? today : undefined}
                value={details[field] ?? ''}
                onChange={(e) => setDetails((d) => ({ ...d, [field]: e.target.value }))}
              />
            </div>
          );
        })}
      {action.needsReason && (
        <div className="field">
          <label htmlFor="workflow-reason">Reason</label>
          <textarea
            id="workflow-reason"
            rows={2}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      )}
      {(type === 'COMPLETE' || type === 'INPUT_RECEIVED' || type === 'RESUME') && (
        <div className="field">
          <label htmlFor="workflow-comment">
            Comment{chosen?.needsComment ? '' : ' (optional)'}
          </label>
          <textarea
            id="workflow-comment"
            rows={3}
            maxLength={2000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </div>
      )}
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={busy}>
          {busy
            ? 'Saving…'
            : type === 'COMPLETE'
              ? `Complete stage ${stage?.stageNo}`
              : action.label}
        </button>
      </div>
    </form>
  );
}

function StageFileForm({
  workflow,
  onUploaded,
}: {
  workflow: WorkflowView;
  onUploaded: (notice: string) => void;
}) {
  const stage = workflow.stages.find((s) => s.stageNo === workflow.currentStageNo);
  const kind = stageFileKind(stage, isGeneral(workflow));
  const [files, setFiles] = useState<File[]>([]);
  const [inputKey, setInputKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (files.length === 0) {
      setError('Choose one or more files to add');
      return;
    }
    setBusy(true);
    setError(null);
    const result = await uploadEach(files, kind, `/workflows/${workflow.id}/files`);
    setBusy(false);
    if (result.failed.length > 0) setError(failedText(result.failed));
    if (result.uploaded.length > 0) {
      setFiles([]);
      setInputKey((k) => k + 1);
      onUploaded(`${uploadedText(result.uploaded)} to stage ${stage?.stageNo}.`);
    }
  }

  return (
    <form className="stage-file-form" onSubmit={submit} noValidate>
      {error && <FormMessage kind="error">{error}</FormMessage>}
      <div className="field">
        <label htmlFor="stage-file">Add files</label>
        <input
          key={inputKey}
          id="stage-file"
          type="file"
          multiple
          onChange={(e) => setFiles([...(e.target.files ?? [])])}
        />
        <div className="field-hint">You can choose several files at once.</div>
      </div>
      <div className="form-actions">
        <button type="submit" className="button-secondary" disabled={busy}>
          {busy ? 'Uploading…' : files.length > 1 ? `Add ${files.length} files` : 'Add the file'}
        </button>
      </div>
    </form>
  );
}
function WorkflowHistory({ workflow }: { workflow: WorkflowView }) {
  return (
    <details>
      <summary>Stage history ({workflow.history.length})</summary>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">When</th>
            <th scope="col">What</th>
            <th scope="col">Stage</th>
            <th scope="col">Who</th>
            <th scope="col">Details</th>
          </tr>
        </thead>
        <tbody>
          {workflow.history.map((e) => (
            <tr key={e.id}>
              <td>{formatDateTime(e.occurredAt)}</td>
              <td>{EVENT_LABELS[e.action] ?? e.action}</td>
              <td>
                {e.stageNo ? `${e.stageNo}. ${e.stageName ?? ''}` : ''} (D{e.draftNo})
              </td>
              <td>{e.actor ?? 'System'}</td>
              <td>{[e.outcome, e.reason].filter(Boolean).join(': ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

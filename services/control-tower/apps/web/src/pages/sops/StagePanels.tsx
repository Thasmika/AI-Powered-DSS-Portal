import { type FormEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import {
  FILE_HEAD_BYTES,
  FILE_SIZE_HARD_LIMIT_MB,
  fileProblem,
  MAX_REVIEWERS,
  REVIEW_RESPONSE_LABELS,
  REVIEW_RESPONSES,
  type ReviewerCandidate,
  type ReviewResponse,
  type ReviewView,
  type WorkflowView,
} from '@dss/shared';
import { api, apiUpload } from '../../api/client.ts';
import { toApiError } from '../../api/use-api.ts';
import { FormMessage } from '../../components/Field.tsx';
import { formatDateTime } from '../../format.ts';

/**
 * Stage 3 internal review (B-15, C-06): the reviewers of every draft with their answers,
 * nominating and removing reviewers (SOP owner or DSS Manager), and the reviewer's own answer.
 */
export function ReviewPanel({
  workflow,
  onDone,
}: {
  workflow: WorkflowView;
  onDone: (notice: string) => void;
}) {
  const drafts = [...new Set(workflow.reviews.map((r) => r.draftNo))];

  return (
    <section className="card card-wide" aria-labelledby="reviews-heading">
      <h3 id="reviews-heading">Internal review</h3>
      {drafts.length === 0 && <p>No reviewers nominated yet.</p>}
      {drafts.map((draftNo) => (
        <table className="data-table" key={draftNo}>
          <caption>
            Draft D{draftNo}
            {draftNo === workflow.draftNo ? ' (current)' : ''}
          </caption>
          <thead>
            <tr>
              <th scope="col">Reviewer</th>
              <th scope="col">Answer</th>
              <th scope="col">Comment</th>
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {workflow.reviews
              .filter((r) => r.draftNo === draftNo)
              .map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.reviewer.fullName}
                    <div className="field-hint">
                      {r.reviewer.team}; nominated by {r.nominatedBy}
                    </div>
                  </td>
                  <td>
                    {r.responseLabel ?? 'Waiting'}
                    {r.respondedAt && (
                      <div className="field-hint">{formatDateTime(r.respondedAt)}</div>
                    )}
                    {r.recordedBy && (
                      <div className="field-hint">
                        Given outside the system; recorded by {r.recordedBy}
                      </div>
                    )}
                  </td>
                  <td>{r.comment ?? ''}</td>
                  <td className="row-actions">
                    {workflow.review.canNominate &&
                      draftNo === workflow.draftNo &&
                      r.response === null && (
                        <>
                          <ReviewerDialog
                            workflow={workflow}
                            review={r}
                            mode="remove"
                            onDone={onDone}
                          />
                          <ReviewerDialog
                            workflow={workflow}
                            review={r}
                            mode="outside"
                            onDone={onDone}
                          />
                        </>
                      )}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      ))}
      {workflow.review.canNominate && <NominateForm workflow={workflow} onDone={onDone} />}
      {workflow.review.myNominationId !== null && (
        <RespondForm workflow={workflow} onDone={onDone} />
      )}
    </section>
  );
}

/**
 * For a reviewer who has not answered (B-25): remove them with a reason, or record the
 * answer they gave outside the system with a note. Either lets the review be concluded.
 */
function ReviewerDialog({
  workflow,
  review,
  mode,
  onDone,
}: {
  workflow: WorkflowView;
  review: ReviewView;
  mode: 'remove' | 'outside';
  onDone: (notice: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [response, setResponse] = useState<ReviewResponse>('APPROVED');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = review.reviewer.fullName;
  const id = `reviewer-${mode}-${review.id}`;
  const remove = mode === 'remove';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (text.trim().length < 3) {
      setError(
        remove
          ? 'Give the reason for removing the reviewer'
          : 'Say how and when the reviewer answered',
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const base = `/workflows/${workflow.id}/reviewers/${review.id}`;
      await (remove
        ? api(`${base}/remove`, {
            method: 'POST',
            body: { rowVersion: workflow.rowVersion, reason: text.trim() },
          })
        : api(`${base}/outside-review`, {
            method: 'POST',
            body: { rowVersion: workflow.rowVersion, response, note: text.trim() },
          }));
      dialog.current?.close();
      onDone(
        remove
          ? `${name} is no longer a reviewer.`
          : `The answer ${name} gave outside the system is recorded.`,
      );
    } catch (caught) {
      setError(toApiError(caught).message);
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="button-secondary"
        onClick={() => dialog.current?.showModal()}
      >
        {remove ? 'Remove' : 'Record outside answer'}
        <span className="visually-hidden"> for {name}</span>
      </button>
      <dialog ref={dialog} className="dialog" aria-labelledby={`${id}-heading`}>
        <form onSubmit={submit} noValidate>
          <h2 id={`${id}-heading`}>
            {remove ? `Remove ${name} as a reviewer` : `Record the answer of ${name}`}
          </h2>
          <p className="field-hint">
            {remove
              ? 'Use this when the reviewer cannot answer, for example when they are on leave.'
              : 'Use this when the reviewer answered by e-mail, by phone or in a meeting. Keep the e-mail or meeting note as evidence.'}
          </p>
          {error && <FormMessage kind="error">{error}</FormMessage>}
          {!remove && (
            <div className="field">
              <label htmlFor={`${id}-response`}>Their answer</label>
              <select
                id={`${id}-response`}
                value={response}
                onChange={(e) => setResponse(e.target.value as ReviewResponse)}
              >
                {REVIEW_RESPONSES.map((r) => (
                  <option key={r} value={r}>
                    {REVIEW_RESPONSE_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <label htmlFor={`${id}-text`}>{remove ? 'Reason' : 'Note'}</label>
            <textarea
              id={`${id}-text`}
              rows={3}
              maxLength={remove ? 500 : 2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={remove ? '' : 'For example: approved by e-mail on 18 November'}
            />
          </div>
          <div className="dialog-actions">
            <button type="submit" className="button-primary" disabled={busy}>
              {busy ? 'Saving…' : remove ? 'Remove reviewer' : 'Record answer'}
            </button>
            <button
              type="button"
              className="button-secondary"
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

function NominateForm({
  workflow,
  onDone,
}: {
  workflow: WorkflowView;
  onDone: (notice: string) => void;
}) {
  const [candidates, setCandidates] = useState<ReviewerCandidate[] | null>(null);
  const [chosen, setChosen] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = new Set(
    workflow.reviews.filter((r) => r.draftNo === workflow.draftNo).map((r) => r.reviewer.id),
  );

  useEffect(() => {
    let live = true;
    api<ReviewerCandidate[]>(`/workflows/${workflow.id}/reviewer-candidates`)
      .then((list) => live && setCandidates(list))
      .catch((caught: unknown) => live && setError(toApiError(caught).message));
    return () => {
      live = false;
    };
  }, [workflow.id]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (chosen.length === 0) {
      setError('Choose at least one reviewer');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/workflows/${workflow.id}/reviewers`, {
        method: 'POST',
        body: { rowVersion: workflow.rowVersion, userIds: chosen },
      });
      onDone(`${chosen.length} reviewer${chosen.length === 1 ? '' : 's'} nominated.`);
    } catch (caught) {
      setError(toApiError(caught).message);
      setBusy(false);
    }
  }

  const available = (candidates ?? []).filter((c) => !current.has(c.id));
  return (
    <form onSubmit={submit} noValidate>
      <h4>Nominate reviewers for {workflow.draftCode}</h4>
      <p className="field-hint">
        Any active user can review, from any team. At most {MAX_REVIEWERS} per draft. Hold Ctrl to
        choose more than one.
      </p>
      {error && <FormMessage kind="error">{error}</FormMessage>}
      <div className="field">
        <label htmlFor="reviewer-select">Reviewers</label>
        <select
          id="reviewer-select"
          multiple
          size={Math.min(8, Math.max(3, available.length))}
          value={chosen.map(String)}
          disabled={candidates === null}
          onChange={(e) =>
            setChosen([...e.target.selectedOptions].map((option) => Number(option.value)))
          }
        >
          {available.map((c) => (
            <option key={c.id} value={c.id}>
              {c.fullName} ({c.team}, {c.email})
            </option>
          ))}
        </select>
      </div>
      <div className="form-actions">
        <button type="submit" className="button-secondary" disabled={busy}>
          {busy ? 'Saving…' : 'Nominate'}
        </button>
      </div>
    </form>
  );
}

function RespondForm({
  workflow,
  onDone,
}: {
  workflow: WorkflowView;
  onDone: (notice: string) => void;
}) {
  const mine = workflow.reviews.find((r) => r.id === workflow.review.myNominationId);
  const [response, setResponse] = useState<ReviewResponse>(mine?.response ?? 'APPROVED');
  const [comment, setComment] = useState(mine?.comment ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const needsComment = response !== 'APPROVED';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (needsComment && !comment.trim()) {
      setError(`"${REVIEW_RESPONSE_LABELS[response]}" needs a comment`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/workflows/${workflow.id}/review`, {
        method: 'POST',
        body: {
          rowVersion: workflow.rowVersion,
          response,
          comment: comment.trim() || undefined,
        },
      });
      onDone(`Your review of ${workflow.draftCode} is saved.`);
    } catch (caught) {
      setError(toApiError(caught).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <h4>Your review of {workflow.draftCode}</h4>
      <p className="field-hint">
        Open the SOP document at the top of the page. You can change your answer until the SOP owner
        records the conclusion.
      </p>
      {error && <FormMessage kind="error">{error}</FormMessage>}
      <div className="field">
        <label htmlFor="review-response">Answer</label>
        <select
          id="review-response"
          value={response}
          onChange={(e) => setResponse(e.target.value as ReviewResponse)}
        >
          {REVIEW_RESPONSES.map((r) => (
            <option key={r} value={r}>
              {REVIEW_RESPONSE_LABELS[r]}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="review-comment">Comment{needsComment ? '' : ' (optional)'}</label>
        <textarea
          id="review-comment"
          rows={3}
          maxLength={2000}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
      </div>
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save my review'}
        </button>
      </div>
    </form>
  );
}

/**
 * Stage 5 optional signature (C-04): drawn on the pad or chosen as an image. It is a
 * visual record only, not a legally binding electronic signature.
 */
export function SignatureForm({
  workflowId,
  onUploaded,
}: {
  workflowId: number;
  onUploaded: (notice: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [drawn, setDrawn] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function clear() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setDrawn(false);
  }

  useEffect(clear, []);

  function point(event: PointerEvent<HTMLCanvasElement>): [number, number] {
    const canvas = event.currentTarget;
    const box = canvas.getBoundingClientRect();
    return [
      ((event.clientX - box.left) * canvas.width) / box.width,
      ((event.clientY - box.top) * canvas.height) / box.height,
    ];
  }

  function down(event: PointerEvent<HTMLCanvasElement>) {
    const ctx = event.currentTarget.getContext('2d');
    if (!ctx) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#1a2b49';
    ctx.beginPath();
    ctx.moveTo(...point(event));
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const ctx = event.currentTarget.getContext('2d');
    if (!ctx) return;
    ctx.lineTo(...point(event));
    ctx.stroke();
    setDrawn(true);
  }

  async function upload(chosen: File) {
    const head = new Uint8Array(await chosen.slice(0, FILE_HEAD_BYTES).arrayBuffer());
    const problem = fileProblem(
      { name: chosen.name, size: chosen.size, head },
      'SIGNATURE',
      FILE_SIZE_HARD_LIMIT_MB,
    );
    if (problem) {
      setError(problem);
      return;
    }
    const form = new FormData();
    form.append('purpose', 'SIGNATURE');
    form.append('file', chosen);
    setBusy(true);
    setError(null);
    try {
      await apiUpload(`/workflows/${workflowId}/files`, form);
      onUploaded('Signature added to stage 5.');
    } catch (caught) {
      setError(toApiError(caught).message);
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (file) {
      await upload(file);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas || !drawn) {
      setError('Sign on the pad or choose an image first');
      return;
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) {
      setError('The signature could not be saved; try again');
      return;
    }
    await upload(new File([blob], 'signature.png', { type: 'image/png' }));
  }

  return (
    <form className="signature-form" onSubmit={submit} noValidate>
      <p className="field-hint">
        A picture of the signature for the record. It is not a legally binding electronic signature.
      </p>
      {error && <FormMessage kind="error">{error}</FormMessage>}
      <canvas
        ref={canvasRef}
        className="signature-pad"
        width={600}
        height={180}
        aria-label="Signature pad: sign with the mouse, a pen or a finger"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => (drawing.current = false)}
        onPointerLeave={() => (drawing.current = false)}
      />
      <div className="field">
        <label htmlFor="signature-file">Or choose an image (.png, .jpg)</label>
        <input
          id="signature-file"
          type="file"
          accept=".png,.jpg,.jpeg"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </div>
      <div className="form-actions">
        <button type="button" className="button-secondary" onClick={clear} disabled={busy}>
          Clear the pad
        </button>
        <button type="submit" className="button-secondary" disabled={busy}>
          {busy ? 'Saving…' : 'Add the signature'}
        </button>
      </div>
    </form>
  );
}

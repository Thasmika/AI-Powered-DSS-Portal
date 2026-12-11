import { type FormEvent, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import {
  FILE_HEAD_BYTES,
  FILE_SIZE_HARD_LIMIT_MB,
  fileProblem,
  IMPORT_COLUMNS,
  type ImportBatchDetail,
  type ImportTotals,
  PERMISSIONS,
  SOP_LEVEL_LABELS,
  signOffRequestSchema,
  totalsBalance,
} from '@dss/shared';
import { api, apiUpload } from '../../api/client.ts';
import { toApiError, useApi } from '../../api/use-api.ts';
import { useCan } from '../../auth/auth-context.ts';
import { FormMessage } from '../../components/Field.tsx';
import { formatBytes, formatDateTime } from '../../format.ts';
import { NotFoundPage } from '../SimplePages.tsx';
import { ImportStatusBadge } from './ImportStatusBadge.tsx';
import { Breadcrumb } from '../../components/Breadcrumb';
import { API_BASE } from '../../api/base.ts';

const POLL_MS = 3000;
const COLUMN_HEADERS: Record<string, string> = {
  ...Object.fromEntries(IMPORT_COLUMNS.map((c) => [c.key, c.header])),
  row: 'Whole row',
};

export function ImportDetailRoute() {
  const { id } = useParams();
  return <ImportDetailPage key={id} id={Number(id)} />;
}

function ImportDetailPage({ id }: { id: number }) {
  const valid = Number.isInteger(id) && id > 0;
  const {
    data: batch,
    error,
    replace,
    reload,
  } = useApi<ImportBatchDetail>(valid ? `/imports/${id}` : null);
  const [notice, setNotice] = useState<string | null>(null);
  const running = batch?.status === 'DRY_RUN' || batch?.status === 'COMMITTING';

  // The check runs in the worker, so the page asks again until it is done.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(reload, POLL_MS);
    return () => clearInterval(timer);
  }, [running, reload]);

  if (!valid || error?.status === 404) return <NotFoundPage />;
  if (error && !batch) return <FormMessage kind="error">{error.message}</FormMessage>;
  if (!batch) return <p>Loading…</p>;

  const changed = (next: ImportBatchDetail, message: string) => {
    replace(next);
    setNotice(message);
  };

  return (
    <section>
      <Breadcrumb to="/admin/imports" label="SOP register import">
        Import {batch.id}
      </Breadcrumb>
      <div className="page-header">
        <h1>
          Import {batch.id}: {batch.workbookName}
        </h1>
      </div>
      {notice && <FormMessage kind="success">{notice}</FormMessage>}

      <dl className="details">
        <dt>Status</dt>
        <dd>
          <ImportStatusBadge status={batch.status} />
        </dd>
        <dt>Uploaded</dt>
        <dd>
          {formatDateTime(batch.createdAt)} by {batch.createdBy}
        </dd>
        <dt>Last checked</dt>
        <dd>{formatDateTime(batch.checkedAt)}</dd>
        <dt>Committed</dt>
        <dd>
          {batch.committedAt
            ? `${formatDateTime(batch.committedAt)} by ${batch.committedBy}`
            : 'Not yet'}
        </dd>
        <dt>Signed off</dt>
        <dd>
          {batch.signedOffAt
            ? `${formatDateTime(batch.signedOffAt)} by ${batch.signedOffBy}`
            : 'Not yet'}
          {batch.signOffNote && <div className="field-hint">{batch.signOffNote}</div>}
        </dd>
      </dl>

      {batch.status === 'DRY_RUN' && (
        <FormMessage kind="info">Checking every row. This page updates by itself.</FormMessage>
      )}
      {batch.status === 'COMMITTING' && (
        <FormMessage kind="info">Writing the SOPs. This page updates by itself.</FormMessage>
      )}
      {batch.status === 'FAILED' && (
        <FormMessage kind="error">
          {batch.failureReason ?? 'The workbook could not be read.'} Fix the workbook and upload it
          again as a new import.
        </FormMessage>
      )}
      {batch.needsRecheck && batch.status === 'VALIDATED' && (
        <FormMessage kind="error">
          Files were added after the last check. Run the check again before committing.
        </FormMessage>
      )}

      {(batch.status === 'VALIDATED' || batch.status === 'DRY_RUN') && (
        <FilesCard batch={batch} onUploaded={reload} />
      )}

      {batch.status === 'VALIDATED' && (
        <ActionsCard
          batch={batch}
          onChanged={(next, message) => changed(next, message)}
          onFailed={reload}
        />
      )}

      {batch.result && <TotalsTable title="Import result" totals={batch.result} />}
      {!batch.result && batch.dryRun && (
        <TotalsTable title="Check result (nothing written yet)" totals={batch.dryRun} />
      )}

      {batch.status === 'COMMITTED' && !batch.signedOffAt && (
        <SignOffCard batch={batch} onSigned={(next) => changed(next, 'Import signed off.')} />
      )}

      {batch.checkedAt && batch.status !== 'FAILED' && <IssuesTable batch={batch} />}
      {batch.status === 'COMMITTED' && batch.files.length > 0 && <FilesTable batch={batch} />}
    </section>
  );
}

function FilesCard({ batch, onUploaded }: { batch: ImportBatchDetail; onUploaded: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [inputKey, setInputKey] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const [progress, setProgress] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (files.length === 0) return setErrors(['Choose one or more SOP documents']);
    const problems: string[] = [];
    let done = 0;
    for (const file of files) {
      setProgress(`Uploading ${done + 1} of ${files.length}: ${file.name}`);
      const head = new Uint8Array(await file.slice(0, FILE_HEAD_BYTES).arrayBuffer());
      const problem = fileProblem(
        { name: file.name, size: file.size, head },
        'SOP_DOCUMENT',
        FILE_SIZE_HARD_LIMIT_MB,
      );
      if (problem) {
        problems.push(`${file.name}: ${problem}`);
        continue;
      }
      const form = new FormData();
      form.append('file', file);
      try {
        await apiUpload(`/imports/${batch.id}/files`, form);
        done++;
      } catch (caught) {
        problems.push(`${file.name}: ${toApiError(caught).message}`);
      }
    }
    setProgress(done > 0 ? `${done} of ${files.length} uploaded.` : null);
    setErrors(problems);
    setFiles([]);
    setInputKey((k) => k + 1);
    if (done > 0) onUploaded();
  }

  return (
    <form className="card card-wide" onSubmit={submit} noValidate>
      <h2>SOP documents ({batch.files.length} uploaded)</h2>
      <p className="field-hint">
        Upload the .pdf or .docx files named in the File name column. They are matched by name,
        ignoring capitals. Run the check again after uploading.
      </p>
      {errors.length > 0 && (
        <FormMessage kind="error">
          <ul>
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </FormMessage>
      )}
      {progress && <p>{progress}</p>}
      <div className="field">
        <label htmlFor="import-files">Files</label>
        <input
          key={inputKey}
          id="import-files"
          type="file"
          multiple
          accept=".pdf,.docx"
          onChange={(e) => setFiles([...(e.target.files ?? [])])}
        />
      </div>
      <div className="form-actions">
        <button
          type="submit"
          className="button-secondary"
          disabled={progress?.startsWith('Uploading')}
        >
          Upload files
        </button>
      </div>
      {batch.files.length > 0 && (
        <details>
          <summary>Uploaded files</summary>
          <ul>
            {batch.files.map((f) => (
              <li key={f.id}>
                {f.originalName} ({formatBytes(f.sizeBytes)})
              </li>
            ))}
          </ul>
        </details>
      )}
    </form>
  );
}

function ActionsCard({
  batch,
  onChanged,
  onFailed,
}: {
  batch: ImportBatchDetail;
  onChanged: (next: ImportBatchDetail, message: string) => void;
  onFailed: () => void;
}) {
  const [busy, setBusy] = useState<'check' | 'commit' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const totals = batch.dryRun;

  async function run(action: 'check' | 'commit') {
    if (
      action === 'commit' &&
      !window.confirm(
        `Write ${totals?.created ?? 0} SOPs now? Rows with problems are skipped. This cannot be undone from this screen.`,
      )
    ) {
      return;
    }
    setBusy(action);
    setError(null);
    try {
      const next = await api<ImportBatchDetail>(
        `/imports/${batch.id}/${action === 'check' ? 'dry-run' : 'commit'}`,
        { method: 'POST' },
      );
      onChanged(
        next,
        action === 'check'
          ? 'The check is running again.'
          : `Import committed: ${next.result?.created ?? 0} SOPs created.`,
      );
    } catch (caught) {
      setError(toApiError(caught).message);
      onFailed();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="card card-wide">
      <h2>Next step</h2>
      {error && <FormMessage kind="error">{error}</FormMessage>}
      <p>
        {totals && totals.rejected > 0
          ? `${totals.rejected} rows have problems and will be skipped. Fix them in the workbook and upload it as a new import, or commit the rest now and import the fixed rows later.`
          : 'Every row passed the check.'}
      </p>
      <div className="form-actions">
        <button
          type="button"
          className="button-primary"
          disabled={busy !== null || batch.needsRecheck || !totals || totals.created === 0}
          onClick={() => run('commit')}
        >
          {busy === 'commit' ? 'Committing…' : `Commit ${totals?.created ?? 0} SOPs`}
        </button>
        <button
          type="button"
          className="button-secondary"
          disabled={busy !== null}
          onClick={() => run('check')}
        >
          Run the check again
        </button>
      </div>
    </div>
  );
}

function TotalsTable({ title, totals }: { title: string; totals: ImportTotals }) {
  const balanced = totalsBalance(totals);
  return (
    <>
      <h2>{title}</h2>
      <p>
        {totals.newClients} new clients, {totals.newLinks} new client and warehouse links,{' '}
        {totals.files} documents attached,{' '}
        {totals.oldVersions
          ? `${totals.oldVersions} older versions for the Obsolete SOPs library, `
          : ''}
        {totals.warnings} warnings.
      </p>
      {!balanced && (
        <FormMessage kind="error">
          The totals do not add up. Do not sign off; tell the developer.
        </FormMessage>
      )}
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Warehouse</th>
            <th scope="col">Level</th>
            <th scope="col">Rows in</th>
            <th scope="col">Created</th>
            <th scope="col">Unchanged</th>
            <th scope="col">Rejected</th>
          </tr>
        </thead>
        <tbody>
          {totals.lines.map((line) => (
            <tr key={`${line.warehouseCode}|${line.level}`}>
              <td>{line.warehouseCode}</td>
              <td>{line.level === 'UNKNOWN' ? 'Not readable' : SOP_LEVEL_LABELS[line.level]}</td>
              <td>{line.rowsIn}</td>
              <td>{line.created}</td>
              <td>{line.unchanged}</td>
              <td>{line.rejected}</td>
            </tr>
          ))}
          <tr className="total-row">
            <td colSpan={2}>Total</td>
            <td>{totals.rowsIn}</td>
            <td>{totals.created}</td>
            <td>{totals.unchanged}</td>
            <td>{totals.rejected}</td>
          </tr>
        </tbody>
      </table>
    </>
  );
}

function SignOffCard({
  batch,
  onSigned,
}: {
  batch: ImportBatchDetail;
  onSigned: (next: ImportBatchDetail) => void;
}) {
  const can = useCan();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!can(PERMISSIONS.IMPORTS_SIGN_OFF)) {
    return (
      <FormMessage kind="info">
        Waiting for a DSS Manager to compare the totals with the source register and sign off.
      </FormMessage>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = signOffRequestSchema.safeParse({ note: note || undefined });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the note');
    setBusy(true);
    setError(null);
    try {
      onSigned(
        await api<ImportBatchDetail>(`/imports/${batch.id}/sign-off`, {
          method: 'POST',
          body: parsed.data,
        }),
      );
    } catch (caught) {
      setError(toApiError(caught).message);
      setBusy(false);
    }
  }

  return (
    <form className="card card-wide" onSubmit={submit} noValidate>
      <h2>Sign off</h2>
      <p>
        Sign off when the totals above match the source register: rows in, created, unchanged and
        rejected for each warehouse.
      </p>
      {error && <FormMessage kind="error">{error}</FormMessage>}
      <div className="field">
        <label htmlFor="import-sign-off-note">Note (optional)</label>
        <textarea
          id="import-sign-off-note"
          rows={3}
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? 'Signing off…' : 'Sign off the import'}
        </button>
      </div>
    </form>
  );
}

function IssuesTable({ batch }: { batch: ImportBatchDetail }) {
  return (
    <>
      <div className="page-header">
        <h2>Problems found ({batch.issueCount})</h2>
        {batch.hasErrorReport && (
          <a className="button-secondary" href={`${API_BASE}/imports/${batch.id}/error-report`}>
            Download the error report
          </a>
        )}
      </div>
      {batch.issueCount > batch.issues.length && (
        <p className="field-hint">
          The first {batch.issues.length} are shown. The error report lists all of them.
        </p>
      )}
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Row</th>
            <th scope="col">Column</th>
            <th scope="col">Kind</th>
            <th scope="col">Problem</th>
          </tr>
        </thead>
        <tbody>
          {batch.issues.map((issue, i) => (
            <tr key={i}>
              <td>{issue.rowNumber}</td>
              <td>{COLUMN_HEADERS[issue.column] ?? issue.column}</td>
              <td>
                <span
                  className={`status ${issue.severity === 'ERROR' ? 'status-error' : 'status-warn'}`}
                >
                  {issue.severity === 'ERROR' ? 'Row skipped' : 'Warning'}
                </span>
              </td>
              <td>{issue.message}</td>
            </tr>
          ))}
          {batch.issues.length === 0 && (
            <tr>
              <td colSpan={4} className="empty-row">
                No problems found.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}

function FilesTable({ batch }: { batch: ImportBatchDetail }) {
  return (
    <>
      <h2>Documents</h2>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">File</th>
            <th scope="col">Size</th>
            <th scope="col">Attached to an SOP</th>
          </tr>
        </thead>
        <tbody>
          {batch.files.map((f) => (
            <tr key={f.id}>
              <td>{f.originalName}</td>
              <td>{formatBytes(f.sizeBytes)}</td>
              <td>{f.used ? 'Yes' : 'No, not named on an accepted row'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

import { type FormEvent, useEffect, useState } from 'react';
import {
  deleteFilePurgeRequestSchema,
  FILE_PURGE_STATUS_LABELS,
  type FilePurgePreview,
  type FilePurgeView,
} from '@dss/shared';
import { api } from '../../api/client.ts';
import { toApiError, useApi } from '../../api/use-api.ts';
import { Field, FormMessage } from '../../components/Field.tsx';
import { formatBytes, formatDateTime } from '../../format.ts';
import { API_BASE } from '../../api/base.ts';

const POLL_MS = 3000;

function backupUrl(id: number): string {
  return `${API_BASE}/retention/purges/${id}/backup`;
}

/**
 * Backup, then delete (B-07). Nothing is deleted unless someone does all three steps here:
 * prepare a backup for a day, download it, then delete exactly the files in it.
 * The SOP records, versions and the audit log are always kept.
 */
export function FileCleanupPage() {
  const { data: purges, error, reload } = useApi<FilePurgeView[]>('/retention/purges');
  const [before, setBefore] = useState('');
  const [preview, setPreview] = useState<FilePurgePreview | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waitingFor, setWaitingFor] = useState<number | null>(null);

  // The download is marked once the whole zip has been sent, so the list is asked again.
  const waiting =
    waitingFor !== null && purges?.find((p) => p.id === waitingFor)?.status === 'READY';
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(reload, POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, reload]);

  async function check(event: FormEvent) {
    event.preventDefault();
    setFailure(null);
    setNotice(null);
    try {
      setPreview(
        await api<FilePurgePreview>(`/retention/preview?before=${encodeURIComponent(before)}`),
      );
    } catch (caught) {
      setPreview(null);
      setFailure(toApiError(caught).message);
    }
  }

  async function prepare() {
    if (!preview) return;
    setBusy(true);
    setFailure(null);
    try {
      const created = await api<FilePurgeView>('/retention/purges', {
        method: 'POST',
        body: { before: preview.before },
      });
      setNotice(`Backup ${created.id} is ready. Download it, then delete the files.`);
      setPreview(null);
      reload();
    } catch (caught) {
      setFailure(toApiError(caught).message);
    } finally {
      setBusy(false);
    }
  }

  const open = (purges ?? []).filter((p) => p.status === 'READY' || p.status === 'DOWNLOADED');
  const closed = (purges ?? []).filter((p) => !open.includes(p));

  return (
    <section>
      <div className="page-header">
        <h1>Clean up old files</h1>
      </div>
      <p>
        Nothing is deleted on its own. Here you can delete the files of versions that became
        obsolete before a day you choose, after downloading a backup of exactly those files. The SOP
        records, their versions and the audit log are kept, and the delete is recorded.
      </p>
      {notice && <FormMessage kind="success">{notice}</FormMessage>}
      {failure && <FormMessage kind="error">{failure}</FormMessage>}
      {error && <FormMessage kind="error">{error.message}</FormMessage>}

      <h2>1. Choose the day</h2>
      <form className="toolbar" onSubmit={check}>
        <Field
          label="Obsolete before"
          type="date"
          required
          value={before}
          onChange={(e) => {
            setBefore(e.target.value);
            setPreview(null);
          }}
          hint="Versions replaced before this day are included"
        />
        <button type="submit" className="button-secondary" disabled={!before}>
          Check
        </button>
      </form>
      {preview && (
        <div className="panel">
          <p>
            {preview.fileCount === 0
              ? 'No files of versions obsolete before that day are left.'
              : `${preview.fileCount} files from ${preview.versionCount} obsolete versions, ${formatBytes(preview.totalBytes)} in all.`}
          </p>
          {preview.fileCount > 0 && (
            <button type="button" className="button-primary" disabled={busy} onClick={prepare}>
              Prepare the backup
            </button>
          )}
        </div>
      )}

      {open.length > 0 && <h2>2. Download, then delete</h2>}
      {open.map((purge) => (
        <OpenPurge
          key={purge.id}
          purge={purge}
          onDownload={() => setWaitingFor(purge.id)}
          onChanged={(message) => {
            setNotice(message);
            reload();
          }}
        />
      ))}

      <h2>Earlier backups</h2>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Backup</th>
            <th scope="col">Obsolete before</th>
            <th scope="col">Files</th>
            <th scope="col">Status</th>
            <th scope="col">Prepared</th>
            <th scope="col">Deleted</th>
            <th scope="col">Backup kept at</th>
          </tr>
        </thead>
        <tbody>
          {closed.map((p) => (
            <tr key={p.id}>
              <td>{p.id}</td>
              <td>{p.before}</td>
              <td>
                {p.fileCount} ({formatBytes(p.totalBytes)})
              </td>
              <td>{FILE_PURGE_STATUS_LABELS[p.status]}</td>
              <td>
                {formatDateTime(p.createdAt)} by {p.createdBy}
              </td>
              <td>{p.deletedAt ? `${formatDateTime(p.deletedAt)} by ${p.deletedBy}` : 'No'}</td>
              <td>{p.backupNote ?? ''}</td>
            </tr>
          ))}
          {purges && closed.length === 0 && (
            <tr>
              <td colSpan={7}>None yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

function OpenPurge({
  purge,
  onDownload,
  onChanged,
}: {
  purge: FilePurgeView;
  onDownload: () => void;
  onChanged: (message: string) => void;
}) {
  const [backupNote, setBackupNote] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [noteError, setNoteError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const downloaded = purge.status === 'DOWNLOADED';

  async function send(path: string, body: unknown, message: string) {
    setBusy(true);
    setFailure(null);
    try {
      await api<FilePurgeView>(path, { method: 'POST', body });
      onChanged(message);
    } catch (caught) {
      setFailure(toApiError(caught).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(event: FormEvent) {
    event.preventDefault();
    const parsed = deleteFilePurgeRequestSchema.safeParse({ backupNote, confirm });
    if (!parsed.success) {
      setNoteError(parsed.error.issues.find((i) => i.path[0] === 'backupNote')?.message);
      setFailure(
        parsed.error.issues.some((i) => i.path[0] === 'confirm')
          ? 'Tick the box to confirm the backup is saved'
          : null,
      );
      return;
    }
    setNoteError(undefined);
    await send(
      `/retention/purges/${purge.id}/delete`,
      parsed.data,
      `The ${purge.fileCount} files of backup ${purge.id} were deleted. The records are kept.`,
    );
  }

  return (
    <div className="panel">
      <h3>
        Backup {purge.id}: obsolete before {purge.before}
      </h3>
      <p>
        {purge.fileCount} files, {formatBytes(purge.totalBytes)}. Prepared{' '}
        {formatDateTime(purge.createdAt)} by {purge.createdBy}.{' '}
        {downloaded
          ? `Downloaded ${formatDateTime(purge.downloadedAt)} by ${purge.downloadedBy}.`
          : 'Not downloaded yet.'}
      </p>
      {failure && <FormMessage kind="error">{failure}</FormMessage>}
      <p className="row-actions">
        <a href={backupUrl(purge.id)} onClick={onDownload}>
          Download the backup (zip with a manifest)
        </a>
        <button
          type="button"
          className="button-secondary"
          disabled={busy}
          onClick={() =>
            send(
              `/retention/purges/${purge.id}/cancel`,
              {},
              `Backup ${purge.id} was cancelled. Nothing was deleted.`,
            )
          }
        >
          Cancel, delete nothing
        </button>
      </p>
      {downloaded ? (
        <form onSubmit={remove}>
          <Field
            label="Where is the backup kept?"
            value={backupNote}
            maxLength={500}
            error={noteError}
            hint="For example the SharePoint folder or the backup drive"
            onChange={(e) => setBackupNote(e.target.value)}
          />
          <label className="choice">
            <input
              type="checkbox"
              checked={confirm}
              onChange={(e) => setConfirm(e.target.checked)}
            />{' '}
            I have opened the backup and it holds the files. Delete them from the system.
          </label>
          <button type="submit" className="button-danger" disabled={busy}>
            Delete the {purge.fileCount} files
          </button>
        </form>
      ) : (
        <p className="field-hint">The delete step opens once the whole backup is downloaded.</p>
      )}
    </div>
  );
}

import { type FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  fileExtension,
  IMPORT_WORKBOOK_MAX_MB,
  type ImportBatchDetail,
  type ImportBatchSummary,
} from '@dss/shared';
import { apiUpload } from '../../api/client.ts';
import { toApiError, useApi } from '../../api/use-api.ts';
import { FormMessage } from '../../components/Field.tsx';
import { TableStatusRow } from '../../components/ListControls.tsx';
import { formatDateTime } from '../../format.ts';
import { ImportStatusBadge } from './ImportStatusBadge.tsx';
import { API_BASE } from '../../api/base.ts';

/**
 * The one-time load of the existing SOP register (C-11): download the template,
 * fill it in, upload it, and follow each import to its sign-off.
 */
export function ImportsListPage() {
  const { data, error } = useApi<ImportBatchSummary[]>('/imports');

  return (
    <section>
      <div className="page-header">
        <h1>SOP register import</h1>
        <a className="button-secondary" href={`${API_BASE}/imports/template`}>
          Download the template
        </a>
      </div>
      <ol className="steps">
        <li>
          Download the template and fill in one row per SOP. The Instructions sheet explains each
          column.
        </li>
        <li>Upload the workbook below. The system checks every row and changes nothing yet.</li>
        <li>
          Upload the SOP documents named in the File name column, fix any problems, and run the
          check again.
        </li>
        <li>
          Commit, compare the totals with the source register, and ask a DSS Manager to sign off.
        </li>
      </ol>

      <UploadWorkbookForm />

      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Import</th>
            <th scope="col">Workbook</th>
            <th scope="col">Status</th>
            <th scope="col">Rows</th>
            <th scope="col">Created</th>
            <th scope="col">Uploaded</th>
            <th scope="col">Signed off</th>
          </tr>
        </thead>
        <tbody>
          {data?.map((batch) => {
            const totals = batch.result ?? batch.dryRun;
            return (
              <tr key={batch.id}>
                <td>
                  <Link to={`/admin/imports/${batch.id}`}>Import {batch.id}</Link>
                </td>
                <td>{batch.workbookName}</td>
                <td>
                  <ImportStatusBadge status={batch.status} />
                </td>
                <td>{totals?.rowsIn ?? ''}</td>
                <td>{batch.result ? batch.result.created : ''}</td>
                <td>
                  {formatDateTime(batch.createdAt)}
                  <div className="field-hint">{batch.createdBy}</div>
                </td>
                <td>{formatDateTime(batch.signedOffAt, 'No')}</td>
              </tr>
            );
          })}
          <TableStatusRow
            columns={7}
            loaded={Boolean(data)}
            empty={data?.length === 0}
            failed={Boolean(error)}
            emptyText="No imports yet."
          />
        </tbody>
      </table>
    </section>
  );
}

function UploadWorkbookForm() {
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!file) return setError('Choose the filled-in workbook');
    if (fileExtension(file.name) !== 'xlsx') {
      return setError('The workbook must be an .xlsx file made from the template');
    }
    if (file.size > IMPORT_WORKBOOK_MAX_MB * 1024 * 1024) {
      return setError(`The workbook is larger than ${IMPORT_WORKBOOK_MAX_MB} MB`);
    }
    const form = new FormData();
    form.append('workbook', file);
    setBusy(true);
    setError(null);
    try {
      const batch = await apiUpload<ImportBatchDetail>('/imports', form);
      navigate(`/admin/imports/${batch.id}`);
    } catch (caught) {
      setError(toApiError(caught).message);
      setBusy(false);
    }
  }

  return (
    <form className="card card-wide" onSubmit={submit} noValidate>
      <h2>Upload a workbook</h2>
      {error && <FormMessage kind="error">{error}</FormMessage>}
      <div className="field">
        <label htmlFor="import-workbook">Workbook (.xlsx)</label>
        <input
          id="import-workbook"
          type="file"
          accept=".xlsx"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <div className="field-hint">
          Uploading the same workbook again is safe: SOP IDs that already exist are left unchanged.
        </div>
      </div>
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? 'Uploading…' : 'Upload and check'}
        </button>
      </div>
    </form>
  );
}

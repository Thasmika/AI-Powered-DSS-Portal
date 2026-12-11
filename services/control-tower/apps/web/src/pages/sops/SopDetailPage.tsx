import { type FormEvent, useState } from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router';
import {
  FILE_KIND_LABELS,
  PERMISSIONS,
  SOP_LEVEL_LABELS,
  type SopDetail,
  type StoredFileView,
  TEAM_KEYS,
  UPLOAD_KINDS,
  type UpdateSopRequest,
  updateSopRequestSchema,
  VERSION_REASON_LABELS,
} from '@dss/shared';
import { api, ApiError } from '../../api/client.ts';
import { issuesFromZod, toApiError, useApi } from '../../api/use-api.ts';
import { useCan } from '../../auth/auth-context.ts';
import { Field, FormMessage } from '../../components/Field.tsx';
import { FormActions } from '../../components/FormActions.tsx';
import { formatBytes, formatDateTime } from '../../format.ts';
import { personLabel, usePeople } from '../reference/people.ts';
import { NotFoundPage } from '../SimplePages.tsx';
import { DocumentStatusBadge, ScanStatusBadge } from './badges.tsx';
import { FileLinks } from './FileLinks.tsx';
import { newestFirst } from './file-utils.ts';
import { failedText, uploadEach, uploadedText } from './upload-files.ts';
import { WorkflowPanel } from './WorkflowPanel.tsx';
import { Breadcrumb } from '../../components/Breadcrumb';

type UploadKind = (typeof UPLOAD_KINDS)[number];
const TABS = ['versions', 'files', 'history'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, string> = {
  versions: 'Versions',
  files: 'Files',
  history: 'History',
};

/** A fresh page for each SOP, so an open form never carries over. */
export function SopDetailRoute() {
  const { id } = useParams();
  return <SopDetailPage key={id} id={Number(id)} />;
}

function SopDetailPage({ id }: { id: number }) {
  const location = useLocation();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const valid = Number.isInteger(id) && id > 0;
  const { data: sop, error, replace, reload } = useApi<SopDetail>(valid ? `/sops/${id}` : null);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(
    () => (location.state as { notice?: string } | null)?.notice ?? null,
  );
  const tab: Tab = TABS.find((t) => t === params.get('tab')) ?? 'versions';
  const canManage = can(PERMISSIONS.SOPS_MANAGE);

  // Out of scope answers 404 as well, so a person cannot tell which SOPs exist.
  if (!valid || error?.status === 404) return <NotFoundPage />;
  if (error) return <FormMessage kind="error">{error.message}</FormMessage>;
  if (!sop) return <p>Loading…</p>;

  return (
    <section>
      <Breadcrumb to="/sops" label="SOP library">
        {sop.code}
      </Breadcrumb>
      <div className="page-header">
        <h1>
          {sop.code} {sop.title}
        </h1>
      </div>
      {notice && <FormMessage kind="success">{notice}</FormMessage>}

      <CurrentDocuments sop={sop} />

      {editing ? (
        <SopEditForm
          sop={sop}
          onSaved={(saved) => {
            replace(saved);
            setEditing(false);
            setNotice('Changes saved.');
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <>
          <dl className="details">
            <dt>Level</dt>
            <dd>{SOP_LEVEL_LABELS[sop.level]}</dd>
            <dt>Warehouse</dt>
            <dd>
              {sop.warehouse.code} {sop.warehouse.name}
            </dd>
            <dt>Client</dt>
            <dd>
              {sop.client ? `${sop.client.code} ${sop.client.name}` : 'General (whole warehouse)'}
            </dd>
            <dt>Owner</dt>
            <dd>{sop.owner.fullName}</dd>
            <dt>Agreement clause</dt>
            <dd>{sop.agreementClauseRef ?? 'Not set'}</dd>
            <dt>Active version</dt>
            <dd>{sop.activeVersion?.code ?? 'None yet'}</dd>
            <dt>Open version</dt>
            <dd>
              {sop.openVersion ? (
                <>
                  {sop.openVersion.code}{' '}
                  <DocumentStatusBadge status={sop.openVersion.documentStatus} />
                </>
              ) : (
                'None'
              )}
            </dd>
            <dt>Registered</dt>
            <dd>{formatDateTime(sop.createdAt)}</dd>
          </dl>
          {canManage && (
            <div className="action-bar">
              <button
                type="button"
                className="button-primary"
                onClick={() => {
                  setNotice(null);
                  setEditing(true);
                }}
              >
                Edit
              </button>
            </div>
          )}
        </>
      )}

      <WorkflowPanel
        sop={sop}
        onChanged={(message) => {
          setNotice(message || null);
          reload();
        }}
      />

      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setParams(t === 'versions' ? {} : { tab: t }, { replace: true })}
          >
            {TAB_LABELS[t]}
            {t === 'files' && ` (${listedFiles(sop).length})`}
          </button>
        ))}
      </div>

      {tab === 'versions' && <VersionsTab sop={sop} />}
      {tab === 'files' && (
        <FilesTab
          sop={sop}
          canUpload={canManage}
          onUploaded={(name) => {
            setNotice(`${name}. Files can be opened once the virus check is done.`);
            reload();
          }}
          onRefresh={reload}
        />
      )}
      {tab === 'history' && <HistoryTab sop={sop} />}
    </section>
  );
}

/** Every file except signatures, which show only with the site acknowledgement. */
function listedFiles(sop: SopDetail): StoredFileView[] {
  return sop.files.filter((f) => f.kind !== 'SIGNATURE');
}

function latestDocument(sop: SopDetail, versionCode: string | undefined) {
  if (!versionCode) return null;
  return (
    sop.files
      .filter((f) => f.kind === 'SOP_DOCUMENT' && f.versionCode === versionCode && !f.isArchived)
      .sort(newestFirst)[0] ?? null
  );
}

/** The document in use and the one being worked on, first on the page. */
function CurrentDocuments({ sop }: { sop: SopDetail }) {
  const active = latestDocument(sop, sop.activeVersion?.code);
  const draft = latestDocument(sop, sop.openVersion?.code);
  const rows = [
    { label: 'In use', code: sop.activeVersion?.code, file: active, none: 'No Active version yet' },
    ...(sop.openVersion
      ? [
          {
            label: 'Being worked on',
            code: draft?.draftCode ?? sop.openVersion.code,
            file: draft,
            none: 'No document uploaded for this version yet',
          },
        ]
      : []),
  ];
  return (
    <section className="current-documents" aria-labelledby="current-documents-heading">
      <h2 id="current-documents-heading">SOP document</h2>
      <dl>
        {rows.map((row) => (
          <div key={row.label} className="current-document">
            <dt>
              {row.label}
              {row.code && <span className="current-document-code"> {row.code}</span>}
            </dt>
            <dd>
              {row.file ? (
                <>
                  <span className="current-document-name">{row.file.originalName}</span>{' '}
                  <span className="field-hint">
                    {formatBytes(row.file.sizeBytes)}, uploaded{' '}
                    {formatDateTime(row.file.uploadedAt)}
                  </span>{' '}
                  <FileLinks sopId={sop.id} file={row.file} />
                </>
              ) : (
                <span className="field-hint">{row.none}</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p className="field-hint">
        Word files open after download. Edit the document in Word, then upload the new file on stage
        1.
      </p>
    </section>
  );
}

function SopEditForm({
  sop,
  onSaved,
  onCancel,
}: {
  sop: SopDetail;
  onSaved: (sop: SopDetail) => void;
  onCancel: () => void;
}) {
  const { data: owners } = usePeople({ teamKey: TEAM_KEYS.DSS });
  const [title, setTitle] = useState(sop.title);
  const [ownerId, setOwnerId] = useState(String(sop.owner.id));
  const [clause, setClause] = useState(sop.agreementClauseRef ?? '');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const changes: UpdateSopRequest = {};
    if (title.trim() !== sop.title) changes.title = title;
    if (Number(ownerId) !== sop.owner.id) changes.ownerUserId = Number(ownerId);
    if ((clause.trim() || null) !== sop.agreementClauseRef) changes.agreementClauseRef = clause;
    if (Object.keys(changes).length === 0) {
      onCancel();
      return;
    }
    const parsed = updateSopRequestSchema.safeParse(changes);
    if (!parsed.success) {
      setError(new ApiError(400, 'Check the fields below', issuesFromZod(parsed.error)));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onSaved(await api<SopDetail>(`/sops/${sop.id}`, { method: 'PATCH', body: parsed.data }));
    } catch (caught) {
      setError(toApiError(caught));
      setBusy(false);
    }
  }

  const issue = (field: string) => error?.issueFor(field);
  return (
    <form className="card card-wide" onSubmit={submit} noValidate>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <Field
        label="Title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        error={issue('title')}
        hint="New document file names use the new title. Files already stored keep their names."
        required
      />
      <div className={`field${issue('ownerUserId') ? ' field-invalid' : ''}`}>
        <label htmlFor="sop-edit-owner">SOP owner</label>
        <select id="sop-edit-owner" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
          {owners?.map((p) => (
            <option key={p.id} value={p.id}>
              {personLabel(p)}
            </option>
          ))}
        </select>
        {issue('ownerUserId') && <div className="field-error">{issue('ownerUserId')}</div>}
      </div>
      <Field
        label="Agreement clause (optional)"
        value={clause}
        onChange={(e) => setClause(e.target.value)}
        error={issue('agreementClauseRef')}
      />
      <FormActions busy={busy} label="Save changes" onCancel={onCancel} />
    </form>
  );
}

function VersionsTab({ sop }: { sop: SopDetail }) {
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th scope="col">Version</th>
          <th scope="col">Status</th>
          <th scope="col">Reason</th>
          <th scope="col">Drafts</th>
          <th scope="col">Effective</th>
          <th scope="col">Started</th>
        </tr>
      </thead>
      <tbody>
        {sop.versions.map((v) => (
          <tr key={v.id}>
            <td>{v.code}</td>
            <td>
              <DocumentStatusBadge status={v.documentStatus} />
              {v.supersededBy && <div className="field-hint">Replaced by {v.supersededBy}</div>}
            </td>
            <td>
              {VERSION_REASON_LABELS[v.reason]}
              {v.reasonNote && <div className="field-hint">{v.reasonNote}</div>}
            </td>
            <td>{v.drafts.map((d) => `D${d.draftNo}`).join(', ')}</td>
            <td>{formatDateTime(v.effectiveAt, 'Not yet')}</td>
            <td>{formatDateTime(v.createdAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function FilesTab({
  sop,
  canUpload,
  onUploaded,
  onRefresh,
}: {
  sop: SopDetail;
  canUpload: boolean;
  onUploaded: (name: string) => void;
  onRefresh: () => void;
}) {
  const files = listedFiles(sop);
  const pending = files.some((f) => f.scanStatus === 'PENDING');
  return (
    <>
      {canUpload && <UploadForm sop={sop} onUploaded={onUploaded} />}
      {pending && (
        <div className="action-bar">
          <button type="button" className="button-secondary" onClick={onRefresh}>
            Refresh virus check status
          </button>
        </div>
      )}
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">File</th>
            <th scope="col">Kind</th>
            <th scope="col">Version</th>
            <th scope="col">Size</th>
            <th scope="col">Virus check</th>
            <th scope="col">Uploaded</th>
          </tr>
        </thead>
        <tbody>
          {files.map((f) => (
            <tr key={f.id}>
              <td>
                {f.originalName}
                <div>
                  <FileLinks sopId={sop.id} file={f} />
                </div>
              </td>
              <td>
                {FILE_KIND_LABELS[f.kind]}
                {f.stageNo && <div className="field-hint">Stage {f.stageNo}</div>}
                {f.isArchived && <div className="field-hint">Archived</div>}
              </td>
              <td>{f.draftCode ?? f.versionCode ?? 'None'}</td>
              <td>{formatBytes(f.sizeBytes)}</td>
              <td>
                <ScanStatusBadge status={f.scanStatus} />
              </td>
              <td>
                {formatDateTime(f.uploadedAt)}
                <div className="field-hint">{f.uploadedBy}</div>
              </td>
            </tr>
          ))}
          {files.length === 0 && (
            <tr>
              <td colSpan={6} className="empty-row">
                No files yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}

function UploadForm({ sop, onUploaded }: { sop: SopDetail; onUploaded: (name: string) => void }) {
  const [kind, setKind] = useState<UploadKind>(sop.openVersion ? 'SOP_DOCUMENT' : 'REFERENCE');
  const [files, setFiles] = useState<File[]>([]);
  const [inputKey, setInputKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const single = kind === 'SOP_DOCUMENT';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (files.length === 0) {
      setError(single ? 'Choose a file to upload' : 'Choose one or more files to upload');
      return;
    }
    setBusy(true);
    setError(null);
    const result = await uploadEach(
      single ? files.slice(0, 1) : files,
      kind,
      `/sops/${sop.id}/files`,
      {
        kind,
      },
    );
    setBusy(false);
    if (result.failed.length > 0) setError(failedText(result.failed));
    if (result.uploaded.length > 0) {
      setFiles([]);
      setInputKey((k) => k + 1);
      onUploaded(uploadedText(result.uploaded));
    }
  }

  return (
    <form className="card card-wide" onSubmit={submit} noValidate>
      <h2>Upload files</h2>
      {error && <FormMessage kind="error">{error}</FormMessage>}
      <div className="field">
        <label htmlFor="upload-kind">Kind</label>
        <select
          id="upload-kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as UploadKind)}
        >
          {UPLOAD_KINDS.map((k) => (
            <option key={k} value={k} disabled={k === 'SOP_DOCUMENT' && !sop.openVersion}>
              {FILE_KIND_LABELS[k]}
            </option>
          ))}
        </select>
        <div className="field-hint">
          {single
            ? `One SOP document (.pdf or .docx) for the latest draft of ${sop.openVersion?.code ?? 'the open version'}.`
            : 'Supporting files such as an agreement extract, rate sheet, photo or e-mail. You can choose several.'}
        </div>
      </div>
      <div className="field">
        <label htmlFor="upload-file">{single ? 'File' : 'Files'}</label>
        <input
          key={inputKey}
          id="upload-file"
          type="file"
          multiple={!single}
          onChange={(e) => setFiles([...(e.target.files ?? [])])}
        />
      </div>
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? 'Uploading…' : 'Upload'}
        </button>
      </div>
    </form>
  );
}
const ACTION_LABELS: Record<string, string> = {
  SOP_CREATED: 'SOP registered',
  SOP_UPDATED: 'Details changed',
  SOP_IMPORTED: 'Imported from the register',
  FILE_UPLOADED: 'File uploaded',
  FILE_SCANNED: 'Virus check done',
  FILE_DOWNLOADED: 'File downloaded',
  FILE_ARCHIVED: 'File moved to Obsolete',
  WORKFLOW_STARTED: 'Workflow started',
  STAGE_COMPLETED: 'Stage completed',
  STAGE_RETURNED: 'Sent back to stage 1',
  STAGE_AWAITING_INPUT: 'Awaiting input',
  STAGE_INPUT_RECEIVED: 'Input received',
  STAGE_HELD: 'Put on hold',
  STAGE_RESUMED: 'Resumed',
  STAGE_SKIPPED: 'Stage skipped',
  CANCEL_REQUESTED: 'Cancellation asked',
  CANCEL_REFUSED: 'Cancellation refused',
  WORKFLOW_CANCELLED: 'Workflow cancelled',
  VERSION_PUBLISHED: 'Version published',
};

function describe(detail: unknown): string {
  if (!detail || typeof detail !== 'object') return '';
  const d = detail as Record<string, unknown>;
  if (typeof d.name === 'string') {
    return typeof d.status === 'string' ? `${d.name}: ${d.status}` : d.name;
  }
  return Object.entries(d)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number')
    .map(([key, value]) => `${key}: ${String(value)}`)
    .join(', ');
}

function HistoryTab({ sop }: { sop: SopDetail }) {
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th scope="col">When</th>
          <th scope="col">What</th>
          <th scope="col">Who</th>
          <th scope="col">Details</th>
        </tr>
      </thead>
      <tbody>
        {sop.history.map((h) => (
          <tr key={h.id}>
            <td>{formatDateTime(h.occurredAt)}</td>
            <td>{ACTION_LABELS[h.action] ?? h.action}</td>
            <td>{h.actor ?? 'System'}</td>
            <td>{describe(h.detail)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

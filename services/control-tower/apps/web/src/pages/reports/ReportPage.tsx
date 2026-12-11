import { type FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  cellText,
  type ClientListResponse,
  type ExportFormat,
  PERIOD_LABELS,
  PERIODS,
  PERMISSIONS,
  REPORT_FILTERS,
  type ReportColumn,
  type ReportFilterKey,
  type ReportRow,
  type ReportView,
  reportDefinition,
  SLA_INDICATOR_LABELS,
  SOP_LEVEL_LABELS,
  SOP_LEVELS,
  SOP_STATE_LABELS,
  SOP_STATES,
  STAGE_TEAMS,
  type WeeklyArchiveItem,
  type WeeklyRecipientsView,
} from '@dss/shared';
import { api } from '../../api/client.ts';
import { toApiError, useApi } from '../../api/use-api.ts';
import { useCan, useCurrentUser } from '../../auth/auth-context.ts';
import { FormMessage } from '../../components/Field.tsx';
import { FilterSelect } from '../../components/ListControls.tsx';
import { formatBytes, formatDay, formatDateTime } from '../../format.ts';
import { NotFoundPage } from '../SimplePages.tsx';
import { useFilterParams } from '../../widgets/filter-params.ts';
import { KpiRow, KpiTile } from '../../widgets/KpiTile.tsx';
import { PrintButton } from '../../widgets/Panel.tsx';
import { API_BASE } from '../../api/base.ts';

const FORMAT_LABELS: Record<ExportFormat, string> = {
  xlsx: 'Download Excel',
  csv: 'Download CSV',
  pdf: 'Download PDF',
};

const STAGE_OPTIONS = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ value: String(n), text: `Stage ${n}` }));

/** One report: its filters, summary, table and the downloads the person may make. */
export function ReportPage() {
  const { key = '' } = useParams();
  const definition = reportDefinition(key);
  if (!definition) return <NotFoundPage />;
  return <Report key={key} reportKey={key} name={definition.name} />;
}

function Report({ reportKey, name }: { reportKey: string; name: string }) {
  const offered: readonly ReportFilterKey[] = REPORT_FILTERS[reportKey] ?? [];
  const filters = useFilterParams(offered);
  const query = filters.query().toString();
  const { data, error, loading } = useApi<ReportView>(
    `/reports/${reportKey}${query ? `?${query}` : ''}`,
  );

  return (
    <section aria-busy={loading}>
      <p className="breadcrumb no-print">
        <Link to="/reports">Reports</Link>
      </p>
      <div className="page-header">
        <h1>{data?.name ?? name}</h1>
        <div className="action-bar no-print">
          {data?.canExport &&
            data.formats.map((format) => (
              <a
                key={format}
                className="button-secondary"
                href={`${API_BASE}/reports/${reportKey}/export?${new URLSearchParams({ format, ...Object.fromEntries(filters.query()) })}`}
                download
              >
                {FORMAT_LABELS[format]}
              </a>
            ))}
          <PrintButton />
        </div>
      </div>
      {data && <p className="lead">{data.description}</p>}
      {data && !data.canExport && (
        <p className="field-hint">
          You may view this report but not download it. The DSS Manager can give you the export
          right.
        </p>
      )}

      <ReportFilters offered={offered} filters={filters} />

      {error && <FormMessage kind="error">{error.message}</FormMessage>}

      {data && data.summary.length > 0 && (
        <KpiRow>
          {data.summary.map((s) => (
            <KpiTile key={s.label} label={s.label} value={s.value} />
          ))}
        </KpiRow>
      )}

      {data && data.rows.length < data.total && (
        <FormMessage kind="info">
          Showing the first {data.rows.length} of {data.total} rows. Narrow the filters, or download
          the report for every row.
        </FormMessage>
      )}

      {(data || !error) && <ReportTable columns={data?.columns} rows={data?.rows} />}

      {reportKey === 'weekly' && <WeeklyArchive />}
      {reportKey === 'weekly' && <WeeklyRecipients />}
    </section>
  );
}

function ReportFilters({
  offered,
  filters,
}: {
  offered: readonly ReportFilterKey[];
  filters: ReturnType<typeof useFilterParams>;
}) {
  const user = useCurrentUser();
  const can = useCan();
  const wantsClients = offered.includes('clientId') && can(PERMISSIONS.CLIENTS_VIEW);
  const { data: clients } = useApi<ClientListResponse>(
    wantsClients ? '/clients?pageSize=500&sort=code' : null,
  );
  if (offered.length === 0) return null;
  const select = (
    name: ReportFilterKey,
    label: string,
    options: { value: string; text: string }[],
  ) => (
    <FilterSelect
      key={name}
      label={label}
      value={filters.get(name)}
      options={options}
      onChange={(value) => filters.update({ [name]: value })}
    />
  );

  return (
    <div className="toolbar no-print">
      {offered.map((name) => {
        switch (name) {
          case 'warehouseId':
            return select(
              name,
              'Warehouse',
              user.warehouses.map((w) => ({ value: String(w.id), text: w.code })),
            );
          case 'clientId':
            return clients
              ? select(
                  name,
                  'Client',
                  clients.items.map((c) => ({ value: String(c.id), text: c.code })),
                )
              : null;
          case 'teamKey':
            return select(
              name,
              'Team',
              STAGE_TEAMS.map((t) => ({ value: t, text: t })),
            );
          case 'stageNo':
            return select(name, 'Stage', STAGE_OPTIONS);
          case 'level':
            return select(
              name,
              'Level',
              SOP_LEVELS.map((l) => ({ value: l, text: SOP_LEVEL_LABELS[l] })),
            );
          case 'state':
            return select(
              name,
              'Status',
              SOP_STATES.map((s) => ({ value: s, text: SOP_STATE_LABELS[s] })),
            );
          case 'period':
            return select(
              name,
              'Period',
              PERIODS.map((p) => ({ value: p, text: PERIOD_LABELS[p] })),
            );
          case 'from':
          case 'to':
            return (
              <label key={name} className="toolbar-filter">
                <span>{name === 'from' ? 'From' : 'To'}</span>
                <input
                  type="date"
                  value={filters.get(name) ?? ''}
                  onChange={(e) => filters.update({ [name]: e.target.value || null })}
                />
              </label>
            );
          default:
            return (
              <TextFilter
                key={`${name}-${filters.get(name) ?? ''}`}
                label={TEXT_FILTER_LABELS[name]}
                initial={filters.get(name) ?? ''}
                numeric={name === 'batchId'}
                onApply={(value) => filters.update({ [name]: value || null })}
              />
            );
        }
      })}
    </div>
  );
}

const TEXT_FILTER_LABELS: Partial<Record<ReportFilterKey, string>> = {
  search: 'Search',
  action: 'Action',
  entityType: 'Record type',
  batchId: 'Import number',
};

function TextFilter({
  label = 'Search',
  initial,
  numeric,
  onApply,
}: {
  label?: string;
  initial: string;
  numeric: boolean;
  onApply: (value: string) => void;
}) {
  const [text, setText] = useState(initial);
  function submit(event: FormEvent) {
    event.preventDefault();
    onApply(text.trim());
  }
  return (
    <form className="toolbar-filter" onSubmit={submit}>
      <label>
        <span>{label}</span>
        <span className="toolbar-search">
          <input
            type={numeric ? 'number' : 'search'}
            min={numeric ? 1 : undefined}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className="button-secondary">
            Apply
          </button>
        </span>
      </label>
    </form>
  );
}

function ReportTable({
  columns,
  rows,
}: {
  columns: readonly ReportColumn[] | undefined;
  rows: ReportRow[] | undefined;
}) {
  const numeric = (c: ReportColumn) => c.type === 'number' || c.type === 'percent';
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr>
            {(columns ?? []).map((c) => (
              <th key={c.key} scope="col" className={numeric(c) ? 'numeric' : undefined}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {columns &&
            rows?.map((row, index) => (
              <tr
                key={index}
                className={row.sla === SLA_INDICATOR_LABELS.OVER_SLA ? 'row-overdue' : undefined}
              >
                {columns.map((c) => {
                  const text = cellText(c, row[c.key] ?? null);
                  const sopId = row.sopId;
                  return (
                    <td key={c.key} className={numeric(c) ? 'numeric' : undefined}>
                      {c.linkToSop && typeof sopId === 'number' ? (
                        <Link to={`/sops/${sopId}`}>{text}</Link>
                      ) : (
                        text
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          {(!rows || rows.length === 0) && (
            <tr>
              <td colSpan={Math.max(1, columns?.length ?? 1)} className="empty-row">
                {rows ? 'No rows match these filters.' : 'Loading…'}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Department-wide PDFs kept by the worker; only people who see every SOP get the list. */
function WeeklyArchive() {
  const { data, error } = useApi<WeeklyArchiveItem[]>('/reports/weekly/archive');
  if (error?.status === 403) return null;
  return (
    <section className="workflow-panel">
      <h2>Kept weekly reports (whole department)</h2>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Week ending</th>
            <th scope="col">Made</th>
            <th scope="col">Size</th>
            <th scope="col">
              <span className="visually-hidden">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {data?.map((item) => (
            <tr key={item.id}>
              <td>{formatDay(item.weekEnding)}</td>
              <td>{formatDateTime(item.generatedAt)}</td>
              <td>{formatBytes(item.sizeBytes)}</td>
              <td className="row-actions">
                <a
                  href={`${API_BASE}/reports/weekly/archive/${item.id}/view`}
                  target="_blank"
                  rel="noopener"
                >
                  View
                  <span className="visually-hidden">
                    {' '}
                    the report for {formatDay(item.weekEnding)}
                  </span>
                </a>
                <a href={`${API_BASE}/reports/weekly/archive/${item.id}`} download>
                  Download PDF
                  <span className="visually-hidden"> for {formatDay(item.weekEnding)}</span>
                </a>
              </td>
            </tr>
          ))}
          {data?.length === 0 && (
            <tr>
              <td colSpan={4} className="empty-row">
                No weekly report has been made yet. The worker makes one each week.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

/**
 * Who receives the weekly PDF with a notice and an e-mail (B-08). The DSS Manager always does;
 * the administrator or DSS Manager adds and removes the others.
 */
function WeeklyRecipients() {
  const can = useCan();
  const allowed = can(PERMISSIONS.REPORT_GRANTS_MANAGE);
  const { data, error, replace } = useApi<WeeklyRecipientsView>(
    allowed ? '/reports/weekly/recipients' : null,
  );
  const [chosen, setChosen] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!allowed) return null;

  async function change(path: string, body?: object) {
    setBusy(true);
    setProblem(null);
    try {
      replace(await api<WeeklyRecipientsView>(path, { method: 'POST', body: body ?? {} }));
      setChosen('');
    } catch (caught) {
      setProblem(toApiError(caught).message);
    } finally {
      setBusy(false);
    }
  }

  function add(event: FormEvent) {
    event.preventDefault();
    if (!chosen) {
      setProblem('Choose a person to add');
      return;
    }
    void change('/reports/weekly/recipients', { userId: Number(chosen) });
  }

  return (
    <section className="workflow-panel no-print" aria-labelledby="weekly-recipients-heading">
      <h2 id="weekly-recipients-heading">Who receives the weekly report</h2>
      <p className="field-hint">
        Each Monday the worker makes the PDF and sends these people a notice and an e-mail with a
        link to it. The people added here may also open the kept reports above.
      </p>
      {(error || problem) && <FormMessage kind="error">{problem ?? error?.message}</FormMessage>}
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">E-mail</th>
            <th scope="col">Why</th>
            <th scope="col">
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {data?.managers.map((m) => (
            <tr key={`m${m.id}`}>
              <td>{m.fullName}</td>
              <td>{m.email}</td>
              <td>DSS Manager (always)</td>
              <td />
            </tr>
          ))}
          {data?.added.map((a) => (
            <tr key={`a${a.id}`}>
              <td>{a.fullName}</td>
              <td>{a.email}</td>
              <td>
                Added by {a.addedBy}, {formatDateTime(a.addedAt)}
              </td>
              <td className="row-actions">
                <button
                  type="button"
                  className="button-quiet"
                  disabled={busy}
                  onClick={() => void change(`/reports/weekly/recipients/${a.id}/remove`)}
                >
                  Remove<span className="visually-hidden"> {a.fullName}</span>
                </button>
              </td>
            </tr>
          ))}
          {data && data.managers.length + data.added.length === 0 && (
            <tr>
              <td colSpan={4} className="empty-row">
                Nobody receives the weekly report yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <form onSubmit={add} noValidate>
        <div className="field">
          <label htmlFor="weekly-recipient">Add a person</label>
          <select
            id="weekly-recipient"
            value={chosen}
            disabled={!data}
            onChange={(e) => setChosen(e.target.value)}
          >
            <option value="">Choose…</option>
            {data?.candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.fullName} ({c.team}, {c.email})
              </option>
            ))}
          </select>
        </div>
        <div className="form-actions">
          <button type="submit" className="button-secondary" disabled={busy}>
            Add
          </button>
        </div>
      </form>
    </section>
  );
}

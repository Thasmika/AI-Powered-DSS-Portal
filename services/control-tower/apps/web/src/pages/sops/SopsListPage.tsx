import { Link } from 'react-router';
import {
  type ClientListResponse,
  DEFAULT_WORKFLOW_DEFINITIONS,
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_STATUSES,
  PERMISSIONS,
  SOP_LEVEL_LABELS,
  SOP_LEVELS,
  type SopListQuery,
  type SopListResponse,
  STAGE_TEAMS,
  TEAM_KEYS,
  type WarehouseView,
} from '@dss/shared';
import { useApi } from '../../api/use-api.ts';
import { useCan } from '../../auth/auth-context.ts';
import { FormMessage } from '../../components/Field.tsx';
import {
  FilterSelect,
  Pager,
  SearchBox,
  SortHeader,
  TableStatusRow,
} from '../../components/ListControls.tsx';
import { useListParams } from '../../components/list-params.ts';
import { formatDateTime } from '../../format.ts';
import { usePeople } from '../reference/people.ts';
import { DocumentStatusBadge, SlaBadge, StageStatusBadge } from './badges.tsx';

type SortKey = SopListQuery['sort'];

const PAGE_SIZE = 25;
const FILTERS = [
  'search',
  'warehouseId',
  'clientId',
  'level',
  'documentStatus',
  'ownerUserId',
  'stageNo',
  'teamKey',
  'assigneeUserId',
  'updatedFrom',
  'updatedTo',
];

const STAGE_OPTIONS = DEFAULT_WORKFLOW_DEFINITIONS[0].stages.map((s) => ({
  value: String(s.stageNo),
  text: `${s.stageNo}. ${s.name}`,
}));
const TEAM_OPTIONS = STAGE_TEAMS.map((t) => ({ value: t, text: t }));

/**
 * The SOP register (FR-SOP-05): every SOP the person may see, one row per SOP ID.
 * Stage, team and assignee filter the running workflow.
 */
export function SopsListPage() {
  const can = useCan();
  const { params, sort, order, page, update, sortBy, query } = useListParams<SortKey>('code');
  const { data, error, loading } = useApi<SopListResponse>(`/sops?${query(FILTERS, PAGE_SIZE)}`);
  const { data: warehouses } = useApi<WarehouseView[]>('/warehouses');
  const { data: clients } = useApi<ClientListResponse>('/clients?pageSize=500&sort=code');
  const { data: owners } = usePeople({ teamKey: TEAM_KEYS.DSS });
  const { data: assignees } = usePeople({});

  return (
    <section>
      <div className="page-header">
        <h1>SOP library</h1>
        <div className="row-actions">
          <Link to="/sops/obsolete">Obsolete SOPs</Link>
          {can(PERMISSIONS.SOPS_MANAGE) && (
            <Link to="/sops/new" className="button-primary">
              Register SOP
            </Link>
          )}
        </div>
      </div>

      <div className="toolbar">
        <SearchBox
          key={params.get('search') ?? ''}
          initial={params.get('search') ?? ''}
          label="Search by SOP ID, title or client name"
          placeholder="SOP ID, title or client"
          onSearch={(text) => update({ search: text || null })}
        />
        <FilterSelect
          label="Warehouse"
          value={params.get('warehouseId')}
          options={(warehouses ?? []).map((w) => ({ value: String(w.id), text: w.code }))}
          onChange={(value) => update({ warehouseId: value })}
        />
        <FilterSelect
          label="Client"
          value={params.get('clientId')}
          options={(clients?.items ?? []).map((c) => ({ value: String(c.id), text: c.code }))}
          onChange={(value) => update({ clientId: value })}
        />
        <FilterSelect
          label="Level"
          value={params.get('level')}
          options={SOP_LEVELS.map((level) => ({ value: level, text: SOP_LEVEL_LABELS[level] }))}
          onChange={(value) => update({ level: value })}
        />
        <FilterSelect
          label="Has a version that is"
          value={params.get('documentStatus')}
          options={DOCUMENT_STATUSES.map((s) => ({ value: s, text: DOCUMENT_STATUS_LABELS[s] }))}
          onChange={(value) => update({ documentStatus: value })}
        />
        <FilterSelect
          label="Owner"
          value={params.get('ownerUserId')}
          options={(owners ?? []).map((p) => ({ value: String(p.id), text: p.fullName }))}
          onChange={(value) => update({ ownerUserId: value })}
        />
        <FilterSelect
          label="Current stage"
          value={params.get('stageNo')}
          options={STAGE_OPTIONS}
          onChange={(value) => update({ stageNo: value })}
        />
        <FilterSelect
          label="Team"
          value={params.get('teamKey')}
          options={TEAM_OPTIONS}
          onChange={(value) => update({ teamKey: value })}
        />
        <FilterSelect
          label="Assigned to"
          value={params.get('assigneeUserId')}
          options={(assignees ?? []).map((p) => ({ value: String(p.id), text: p.fullName }))}
          onChange={(value) => update({ assigneeUserId: value })}
        />
        <label className="toolbar-filter">
          <span>Updated from</span>
          <input
            type="date"
            value={params.get('updatedFrom') ?? ''}
            onChange={(e) => update({ updatedFrom: e.target.value || null })}
          />
        </label>
        <label className="toolbar-filter">
          <span>to</span>
          <input
            type="date"
            value={params.get('updatedTo') ?? ''}
            onChange={(e) => update({ updatedTo: e.target.value || null })}
          />
        </label>
      </div>

      {error && <FormMessage kind="error">{error.message}</FormMessage>}

      <table className="data-table" aria-busy={loading}>
        <thead>
          <tr>
            <SortHeader label="SOP ID" sortKey="code" sort={sort} order={order} onSort={sortBy} />
            <SortHeader label="Title" sortKey="title" sort={sort} order={order} onSort={sortBy} />
            <th scope="col">Client</th>
            <th scope="col">Owner</th>
            <th scope="col">Active version</th>
            <th scope="col">Open version</th>
            <th scope="col">Current stage</th>
            <SortHeader
              label="Updated"
              sortKey="updated"
              sort={sort}
              order={order}
              onSort={sortBy}
            />
          </tr>
        </thead>
        <tbody>
          {data?.items.map((sop) => (
            <tr key={sop.id}>
              <td>
                <Link to={`/sops/${sop.id}`}>{sop.code}</Link>
              </td>
              <td>{sop.title}</td>
              <td>{sop.client?.name ?? 'General (whole warehouse)'}</td>
              <td>{sop.owner.fullName}</td>
              <td>{sop.activeVersion?.code ?? 'None yet'}</td>
              <td>
                {sop.openVersion ? (
                  <>
                    {sop.openVersion.code}{' '}
                    <DocumentStatusBadge status={sop.openVersion.documentStatus} />
                  </>
                ) : (
                  'None'
                )}
              </td>
              <td>
                {sop.stage ? (
                  <>
                    {sop.stage.stageNo}. {sop.stage.name}{' '}
                    <StageStatusBadge status={sop.stage.status} /> <SlaBadge sla={sop.stage.sla} />
                    <div className="field-hint">
                      {sop.stage.teamKey}
                      {sop.stage.assignee ? `, ${sop.stage.assignee}` : ''}
                    </div>
                  </>
                ) : (
                  'No workflow running'
                )}
              </td>
              <td>{formatDateTime(sop.updatedAt)}</td>
            </tr>
          ))}
          <TableStatusRow
            columns={8}
            loaded={Boolean(data)}
            empty={data?.items.length === 0}
            failed={Boolean(error)}
            emptyText="No SOPs match these filters."
          />
        </tbody>
      </table>

      {data && (
        <Pager
          page={page}
          pageSize={data.pageSize}
          total={data.total}
          noun="SOPs"
          onPage={(next) => update({ page: String(next) })}
        />
      )}
    </section>
  );
}

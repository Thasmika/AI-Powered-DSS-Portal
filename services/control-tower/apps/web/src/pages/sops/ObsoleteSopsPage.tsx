import { Link } from 'react-router';
import {
  type ClientListResponse,
  type ObsoleteListResponse,
  type ObsoleteSource,
  SOP_LEVEL_LABELS,
  SOP_LEVELS,
  type WarehouseView,
} from '@dss/shared';
import { useApi } from '../../api/use-api.ts';
import { FormMessage } from '../../components/Field.tsx';
import { FilterSelect, Pager, SearchBox, TableStatusRow } from '../../components/ListControls.tsx';
import { useListParams } from '../../components/list-params.ts';
import { formatDate } from '../../format.ts';
import { FileLinks } from './FileLinks.tsx';

const PAGE_SIZE = 25;
const FILTERS = ['search', 'warehouseId', 'clientId', 'level'];

const SOURCE_LABELS: Record<ObsoleteSource, string> = {
  SYSTEM: 'Replaced in the system',
  IMPORTED: 'Imported (before go-live)',
};

/**
 * The Obsolete SOPs library: versions no longer in use, kept read-only for reference.
 * Holds both versions the system replaced and older versions added by import.
 */
export function ObsoleteSopsPage() {
  const { params, page, update, query } = useListParams('code');
  const apiQuery = query(FILTERS, PAGE_SIZE);
  apiQuery.delete('sort');
  apiQuery.delete('order');
  const { data, error, loading } = useApi<ObsoleteListResponse>(`/sops/obsolete?${apiQuery}`);
  const { data: warehouses } = useApi<WarehouseView[]>('/warehouses');
  const { data: clients } = useApi<ClientListResponse>('/clients?pageSize=500&sort=code');

  return (
    <section>
      <div className="page-header">
        <h1>Obsolete SOPs</h1>
        <Link to="/sops">Back to the SOP library</Link>
      </div>
      <p className="field-hint">
        Versions that are no longer in use. They are kept read-only for reference and audits.
      </p>

      <div className="toolbar">
        <SearchBox
          key={params.get('search') ?? ''}
          initial={params.get('search') ?? ''}
          label="Search by version ID, title or client name"
          placeholder="Version ID, title or client"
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
      </div>

      {error && <FormMessage kind="error">{error.message}</FormMessage>}

      <table className="data-table" aria-busy={loading}>
        <thead>
          <tr>
            <th scope="col">Version</th>
            <th scope="col">Title</th>
            <th scope="col">Warehouse</th>
            <th scope="col">Client</th>
            <th scope="col">Effective from</th>
            <th scope="col">Obsolete since</th>
            <th scope="col">Source</th>
            <th scope="col">Document</th>
          </tr>
        </thead>
        <tbody>
          {data?.items.map((v) => (
            <tr key={v.id}>
              <td>
                <Link to={`/sops/${v.sop.id}`}>{v.code}</Link>
              </td>
              <td>{v.sop.title}</td>
              <td>{v.warehouse.code}</td>
              <td>{v.client?.name ?? 'General (whole warehouse)'}</td>
              <td>{formatDate(v.effectiveAt, 'Not recorded')}</td>
              <td>{formatDate(v.obsoleteSince, 'Not recorded')}</td>
              <td>{SOURCE_LABELS[v.source]}</td>
              <td>
                {v.document ? <FileLinks sopId={v.sop.id} file={v.document} /> : 'No document kept'}
              </td>
            </tr>
          ))}
          <TableStatusRow
            columns={8}
            loaded={Boolean(data)}
            empty={data?.items.length === 0}
            failed={Boolean(error)}
            emptyText="No obsolete versions match these filters."
          />
        </tbody>
      </table>

      {data && (
        <Pager
          page={page}
          pageSize={data.pageSize}
          total={data.total}
          noun="versions"
          onPage={(next) => update({ page: String(next) })}
        />
      )}
    </section>
  );
}

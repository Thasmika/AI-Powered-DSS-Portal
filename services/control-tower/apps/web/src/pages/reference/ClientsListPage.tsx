import { Link } from 'react-router';
import {
  type ClientListQuery,
  type ClientListResponse,
  PERMISSIONS,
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

type SortKey = ClientListQuery['sort'];

const PAGE_SIZE = 25;

/**
 * The clients a person may see (D5, A-29): everyone for DSS, own clients for an
 * MBD member, the MBD team's clients for its manager, and the clients of their
 * warehouses for everyone else.
 */
export function ClientsListPage() {
  const can = useCan();
  const { params, sort, order, page, update, sortBy, query } = useListParams<SortKey>('code');
  const apiQuery = query(['search', 'warehouseId', 'active'], PAGE_SIZE);
  const { data, error, loading } = useApi<ClientListResponse>(`/clients?${apiQuery}`);
  const { data: warehouses } = useApi<WarehouseView[]>('/warehouses');

  return (
    <section>
      <div className="page-header">
        <h1>Clients</h1>
        {can(PERMISSIONS.CLIENTS_MANAGE) && (
          <Link to="/clients/new" className="button-primary">
            Add client
          </Link>
        )}
      </div>

      <div className="toolbar">
        <SearchBox
          key={params.get('search') ?? ''}
          initial={params.get('search') ?? ''}
          label="Search by client code or name"
          placeholder="Code or name"
          onSearch={(text) => update({ search: text || null })}
        />
        <FilterSelect
          label="Warehouse"
          value={params.get('warehouseId')}
          options={(warehouses ?? []).map((w) => ({ value: String(w.id), text: w.code }))}
          onChange={(value) => update({ warehouseId: value })}
        />
        <FilterSelect
          label="Status"
          value={params.get('active')}
          options={[
            { value: 'true', text: 'Active' },
            { value: 'false', text: 'Inactive' },
          ]}
          onChange={(value) => update({ active: value })}
        />
      </div>

      {error && <FormMessage kind="error">{error.message}</FormMessage>}

      <table className="data-table" aria-busy={loading}>
        <thead>
          <tr>
            <SortHeader label="Code" sortKey="code" sort={sort} order={order} onSort={sortBy} />
            <SortHeader label="Name" sortKey="name" sort={sort} order={order} onSort={sortBy} />
            <th scope="col">Warehouses</th>
            <th scope="col">MBD owner</th>
            <th scope="col">DSS assignment</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {data?.items.map((client) => (
            <tr key={client.id}>
              <td>
                <Link to={`/clients/${client.id}`}>{client.code}</Link>
              </td>
              <td>{client.name}</td>
              <td>{client.warehouses.map((w) => w.code).join(', ') || 'None'}</td>
              <td>{client.mbdOwner?.fullName ?? 'Not set'}</td>
              <td>
                {client.dssAssignment.owners.join(', ') || 'No SOPs yet'}
                {client.dssAssignment.lastEditedBy && (
                  <div className="field-hint">
                    Latest document by {client.dssAssignment.lastEditedBy},{' '}
                    {formatDateTime(client.dssAssignment.lastEditedAt)}
                  </div>
                )}
              </td>
              <td>{client.isActive ? 'Active' : 'Inactive'}</td>
            </tr>
          ))}
          <TableStatusRow
            columns={6}
            loaded={Boolean(data)}
            empty={data?.items.length === 0}
            failed={Boolean(error)}
            emptyText="No clients match these filters."
          />
        </tbody>
      </table>

      {data && (
        <Pager
          page={page}
          pageSize={data.pageSize}
          total={data.total}
          noun="clients"
          onPage={(next) => update({ page: String(next) })}
        />
      )}
    </section>
  );
}

import { Link } from 'react-router';
import { PERMISSIONS, ROLES, TEAMS, type UserListQuery, type UserListResponse } from '@dss/shared';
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
import { StatusBadge } from '../../components/StatusBadge.tsx';
import { formatDateTime, roleName } from '../../format.ts';

type SortKey = UserListQuery['sort'];

const PAGE_SIZE = 25;

/**
 * The user list (12.1). Search, filters, sort and page live in the address,
 * so the back button and a copied link show the same list.
 */
export function UsersListPage() {
  const can = useCan();
  const { params, sort, order, page, update, sortBy, query } = useListParams<SortKey>('name');
  const apiQuery = query(['search', 'teamKey', 'roleKey', 'active'], PAGE_SIZE);
  const { data, error, loading } = useApi<UserListResponse>(`/users?${apiQuery}`);

  return (
    <section>
      <div className="page-header">
        <h1>Users</h1>
        {can(PERMISSIONS.USERS_MANAGE) && (
          <Link to="/admin/users/new" className="button-primary">
            Add user
          </Link>
        )}
      </div>

      <div className="toolbar">
        {/* The key starts a fresh box whenever the address changes, for example with Back. */}
        <SearchBox
          key={params.get('search') ?? ''}
          initial={params.get('search') ?? ''}
          label="Search by name or e-mail"
          placeholder="Name or e-mail"
          onSearch={(text) => update({ search: text || null })}
        />
        <FilterSelect
          label="Team"
          value={params.get('teamKey')}
          options={TEAMS.map((t) => ({ value: t.key, text: t.name }))}
          onChange={(value) => update({ teamKey: value })}
        />
        <FilterSelect
          label="Role"
          value={params.get('roleKey')}
          options={ROLES.map((r) => ({ value: r.key, text: r.name }))}
          onChange={(value) => update({ roleKey: value })}
        />
        <FilterSelect
          label="Account"
          value={params.get('active')}
          options={[
            { value: 'true', text: 'Enabled' },
            { value: 'false', text: 'Disabled' },
          ]}
          onChange={(value) => update({ active: value })}
        />
      </div>

      {error && <FormMessage kind="error">{error.message}</FormMessage>}

      <table className="data-table" aria-busy={loading}>
        <thead>
          <tr>
            <SortHeader label="Name" sortKey="name" sort={sort} order={order} onSort={sortBy} />
            <SortHeader label="E-mail" sortKey="email" sort={sort} order={order} onSort={sortBy} />
            <th scope="col">Team</th>
            <th scope="col">Roles</th>
            <th scope="col">Status</th>
            <SortHeader
              label="Last sign-in"
              sortKey="lastLogin"
              sort={sort}
              order={order}
              onSort={sortBy}
            />
          </tr>
        </thead>
        <tbody>
          {data?.items.map((user) => (
            <tr key={user.id}>
              <td>
                <Link to={`/admin/users/${user.id}`}>{user.fullName}</Link>
              </td>
              <td>{user.email}</td>
              <td>{user.team.name}</td>
              <td>{user.roles.map(roleName).join(', ')}</td>
              <td>
                <StatusBadge status={user.status} />
              </td>
              <td>{formatDateTime(user.lastLoginAt, 'Never')}</td>
            </tr>
          ))}
          <TableStatusRow
            columns={6}
            loaded={Boolean(data)}
            empty={data?.items.length === 0}
            failed={Boolean(error)}
            emptyText="No users match these filters."
          />
        </tbody>
      </table>

      {data && (
        <Pager
          page={page}
          pageSize={data.pageSize}
          total={data.total}
          noun="users"
          onPage={(next) => update({ page: String(next) })}
        />
      )}
    </section>
  );
}

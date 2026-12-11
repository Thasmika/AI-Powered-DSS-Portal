import type { RoleView, TeamView, WarehouseView } from '@dss/shared';
import { useApi } from '../../api/use-api.ts';

/** Teams, roles and warehouses for the user form. Pass false to load nothing yet. */
export function useUserFormLists(enabled: boolean) {
  const teams = useApi<TeamView[]>(enabled ? '/teams' : null);
  const roles = useApi<RoleView[]>(enabled ? '/roles' : null);
  const warehouses = useApi<WarehouseView[]>(enabled ? '/warehouses' : null);
  const error = teams.error ?? roles.error ?? warehouses.error;
  const lists =
    teams.data && roles.data && warehouses.data
      ? { teams: teams.data, roles: roles.data, warehouses: warehouses.data }
      : null;
  return { lists, error };
}

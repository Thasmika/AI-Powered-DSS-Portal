import type { PersonOption } from '@dss/shared';
import { useApi } from '../../api/use-api.ts';

/** Active people for a "choose a person" list, optionally with one role or team. */
export function usePeople(filter: { roleKey?: string; teamKey?: string } = {}, load = true) {
  const query = new URLSearchParams(filter as Record<string, string>);
  return useApi<PersonOption[]>(load ? `/people?${query}` : null);
}

export function personLabel(person: PersonOption): string {
  return `${person.fullName} (${person.email})`;
}

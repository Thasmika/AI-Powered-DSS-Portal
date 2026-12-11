import { useState } from 'react';
import type { TeamView } from '@dss/shared';
import { api } from '../../api/client.ts';
import { toApiError, useApi } from '../../api/use-api.ts';
import { FormMessage } from '../../components/Field.tsx';
import { personLabel, usePeople } from './people.ts';

/** The four teams and their lead, who receives overdue notices for the team (A-18). */
export function TeamsPage() {
  const { data: teams, error, replace } = useApi<TeamView[]>('/teams');
  const { data: people, error: peopleError } = usePeople();
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  async function setLead(team: TeamView, value: string) {
    setMessage(null);
    try {
      const saved = await api<TeamView>(`/teams/${team.key}`, {
        method: 'PATCH',
        body: { leadUserId: value ? Number(value) : null },
      });
      replace((teams ?? []).map((t) => (t.key === saved.key ? saved : t)));
      setMessage({ kind: 'success', text: `${team.name} lead saved.` });
    } catch (caught) {
      setMessage({ kind: 'error', text: toApiError(caught).message });
    }
  }

  const loadError = error ?? peopleError;

  return (
    <section>
      <h1>Teams</h1>
      <p className="field-hint">
        The team lead receives the overdue notices for tasks of the team.
      </p>
      {message && <FormMessage kind={message.kind}>{message.text}</FormMessage>}
      {loadError && <FormMessage kind="error">{loadError.message}</FormMessage>}
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Team</th>
            <th scope="col">Lead</th>
          </tr>
        </thead>
        <tbody>
          {teams?.map((team) => (
            <tr key={team.key}>
              <td>{team.name}</td>
              <td>
                <label className="visually-hidden" htmlFor={`lead-${team.key}`}>
                  Lead of {team.name}
                </label>
                <select
                  id={`lead-${team.key}`}
                  value={team.lead ? String(team.lead.id) : ''}
                  disabled={!people}
                  onChange={(e) => void setLead(team, e.target.value)}
                >
                  <option value="">Not set</option>
                  {people?.map((p) => (
                    <option key={p.id} value={p.id}>
                      {personLabel(p)}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

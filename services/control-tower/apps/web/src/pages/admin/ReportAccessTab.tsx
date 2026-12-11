import { useState } from 'react';
import type { ReportGrantRequest, ReportGrantRow } from '@dss/shared';
import { api } from '../../api/client.ts';
import { toApiError, useApi } from '../../api/use-api.ts';
import { useAuth } from '../../auth/auth-context.ts';
import { FormMessage } from '../../components/Field.tsx';

type Effect = ReportGrantRequest['effect'];

const CHOICES: { value: Effect; text: string }[] = [
  { value: 'DEFAULT', text: 'Default (from roles)' },
  { value: 'GRANT', text: 'Give' },
  { value: 'REVOKE', text: 'Remove' },
];

/**
 * Each report with Default, Give or Remove for one user (8.4). Choosing
 * Default deletes the user's own row. The reason is optional and audited.
 */
export function ReportAccessTab({
  userId,
  canChange,
  isMe,
}: {
  userId: number;
  canChange: boolean;
  isMe: boolean;
}) {
  const { refresh } = useAuth();
  const { data: rows, error, replace } = useApi<ReportGrantRow[]>(`/users/${userId}/report-grants`);
  const [editing, setEditing] = useState<{ key: string; effect: Effect; reason: string } | null>(
    null,
  );
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (error) return <FormMessage kind="error">{error.message}</FormMessage>;
  if (!rows) return <p>Loading…</p>;

  async function save() {
    if (!editing) return;
    setBusy(true);
    setMessage(null);
    try {
      const updated = await api<ReportGrantRow[]>(
        `/users/${userId}/report-grants/${encodeURIComponent(editing.key)}`,
        {
          method: 'PUT',
          body: { effect: editing.effect, reason: editing.reason.trim() || undefined },
        },
      );
      replace(updated);
      const name = updated.find((r) => r.key === editing.key)?.name ?? editing.key;
      setMessage({ kind: 'success', text: `Report access saved for "${name}".` });
      setEditing(null);
      if (isMe) await refresh();
    } catch (caught) {
      setMessage({ kind: 'error', text: toApiError(caught).message });
    } finally {
      setBusy(false);
    }
  }

  const categories = [...new Set(rows.map((r) => r.category))];

  return (
    <div>
      <p className="lead">
        Reports this person can export. Default follows their roles; Give or Remove overrides that
        for this person only.
      </p>
      {!canChange && (
        <FormMessage kind="info">
          Only an administrator can change report access for accounts with the ADMIN or DSS Manager
          role.
        </FormMessage>
      )}
      {message && <FormMessage kind={message.kind}>{message.text}</FormMessage>}

      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Report</th>
            <th scope="col">From roles</th>
            <th scope="col">Access</th>
            <th scope="col">Result</th>
          </tr>
        </thead>
        {categories.map((category) => (
          <tbody key={category}>
            <tr className="group-row">
              <th scope="colgroup" colSpan={4}>
                {category}
              </th>
            </tr>
            {rows
              .filter((r) => r.category === category)
              .map((row) => {
                const current: Effect = row.override ?? 'DEFAULT';
                const isEditing = editing?.key === row.key;
                return (
                  <tr key={row.key}>
                    <td>
                      <strong>{row.name}</strong>
                      {row.description && <div className="field-hint">{row.description}</div>}
                      {row.reason && !isEditing && (
                        <div className="field-hint">Reason: {row.reason}</div>
                      )}
                    </td>
                    <td>{row.byDefault ? 'Yes' : 'No'}</td>
                    <td>
                      <label className="visually-hidden" htmlFor={`grant-${row.key}`}>
                        Access to {row.name}
                      </label>
                      <select
                        id={`grant-${row.key}`}
                        value={isEditing ? editing.effect : current}
                        disabled={!canChange || busy || (editing !== null && !isEditing)}
                        onChange={(e) =>
                          setEditing({
                            key: row.key,
                            effect: e.target.value as Effect,
                            reason: isEditing ? editing.reason : '',
                          })
                        }
                      >
                        {CHOICES.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.text}
                          </option>
                        ))}
                      </select>
                      {isEditing && (
                        <div className="inline-edit">
                          <label className="visually-hidden" htmlFor={`reason-${row.key}`}>
                            Reason
                          </label>
                          <input
                            id={`reason-${row.key}`}
                            placeholder="Reason (optional)"
                            maxLength={500}
                            value={editing.reason}
                            onChange={(e) => setEditing({ ...editing, reason: e.target.value })}
                          />
                          <button
                            type="button"
                            className="button-primary"
                            disabled={busy || editing.effect === current}
                            onClick={save}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            className="button-secondary"
                            disabled={busy}
                            onClick={() => setEditing(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={`status status-${row.effective ? 'ok' : 'muted'}`}>
                        {row.effective ? 'Can export' : 'No access'}
                      </span>
                    </td>
                  </tr>
                );
              })}
          </tbody>
        ))}
      </table>
    </div>
  );
}

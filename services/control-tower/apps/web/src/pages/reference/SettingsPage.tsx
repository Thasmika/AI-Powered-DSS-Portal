import { type FormEvent, useState } from 'react';
import type { SettingView } from '@dss/shared';
import { api, ApiError } from '../../api/client.ts';
import { toApiError, useApi } from '../../api/use-api.ts';
import { Field, FormMessage } from '../../components/Field.tsx';
import { formatDateTime } from '../../format.ts';

/**
 * Values the administrator can change without a new release (N-01), grouped,
 * each with its allowed range. A change takes effect within a minute.
 */
export function SettingsPage() {
  const { data, error, replace } = useApi<SettingView[]>('/settings');

  if (error) return <FormMessage kind="error">{error.message}</FormMessage>;
  if (!data) return <p>Loading…</p>;

  const groups = [...new Set(data.map((s) => s.group))];

  const list = data;
  function saved(setting: SettingView) {
    replace(list.map((s) => (s.key === setting.key ? setting : s)));
  }

  return (
    <section>
      <h1>Settings</h1>
      <p className="field-hint">
        Every change is kept in the audit log and takes effect within one minute.
      </p>
      {groups.map((group) => (
        <div key={group} className="card card-wide">
          <h2>{group}</h2>
          {data
            .filter((s) => s.group === group)
            .map((setting) => (
              <SettingRow key={setting.key} setting={setting} onSaved={saved} />
            ))}
        </div>
      ))}
    </section>
  );
}

function SettingRow({
  setting,
  onSaved,
}: {
  setting: SettingView;
  onSaved: (setting: SettingView) => void;
}) {
  const [value, setValue] = useState(String(setting.value));
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const changed = Number(value) !== setting.value;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setDone(false);
    setBusy(true);
    try {
      const saved = await api<SettingView>(`/settings/${setting.key}`, {
        method: 'PATCH',
        body: { value: Number(value) },
      });
      onSaved(saved);
      setValue(String(saved.value));
      setDone(true);
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setBusy(false);
    }
  }

  const changedBy = setting.updatedBy
    ? `Last changed by ${setting.updatedBy}, ${formatDateTime(setting.updatedAt)}.`
    : 'Not changed yet.';

  return (
    <form className="setting-row" onSubmit={submit} noValidate>
      <Field
        label={`${setting.description} (${setting.unit})`}
        type="number"
        min={setting.min}
        max={setting.max}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setDone(false);
        }}
        error={
          error?.issueFor('value') ?? (error && !error.issues.length ? error.message : undefined)
        }
        hint={`From ${setting.min} to ${setting.max}. Default ${setting.defaultValue}. ${changedBy}`}
      />
      <button type="submit" className="button-secondary" disabled={busy || !changed}>
        {busy ? 'Saving…' : 'Save'}
      </button>
      {done && <span className="setting-saved">Saved</span>}
    </form>
  );
}

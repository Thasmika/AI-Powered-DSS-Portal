import { type FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  createHolidayRequestSchema,
  dateKeyOf,
  type DueDateResponse,
  type HolidayView,
  PERMISSIONS,
} from '@dss/shared';
import { api, ApiError } from '../../api/client.ts';
import { issuesFromZod, toApiError, useApi } from '../../api/use-api.ts';
import { useCan } from '../../auth/auth-context.ts';
import { Field, FormMessage } from '../../components/Field.tsx';
import { formatDateTime, formatDay } from '../../format.ts';

/**
 * Public holidays (C-20). An SLA day skips weekends and these days.
 * Past holidays stay, because they explain old due dates; only future ones can be removed.
 */
export function HolidaysPage() {
  const can = useCan();
  const [params, setParams] = useSearchParams();
  // Today in Sri Lanka, read once when the page opens.
  const [today] = useState(() => dateKeyOf(new Date()));
  const thisYear = Number(today.slice(0, 4));
  const year = Number(params.get('year')) || thisYear;
  const { data, error, reload } = useApi<HolidayView[]>(`/holidays?year=${year}`);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const canManage = can(PERMISSIONS.REFERENCE_MANAGE);

  async function remove(holiday: HolidayView) {
    if (!window.confirm(`Remove ${holiday.name} on ${formatDay(holiday.date)}?`)) return;
    try {
      await api(`/holidays/${holiday.id}`, { method: 'DELETE' });
      setMessage({ kind: 'success', text: `${holiday.name} removed.` });
      reload();
    } catch (caught) {
      setMessage({ kind: 'error', text: toApiError(caught).message });
    }
  }

  return (
    <section>
      <div className="page-header">
        <h1>Holidays</h1>
      </div>
      <p className="field-hint">
        Sri Lanka public, bank and mercantile holidays from the Government Gazette. An SLA day is 24
        working hours; Saturdays, Sundays and these days do not count.
      </p>

      <div className="toolbar">
        <label className="toolbar-filter">
          <span>Year</span>
          <select value={year} onChange={(e) => setParams({ year: e.target.value })}>
            {[thisYear - 1, thisYear, thisYear + 1, thisYear + 2].map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
      </div>

      {message && <FormMessage kind={message.kind}>{message.text}</FormMessage>}
      {error && <FormMessage kind="error">{error.message}</FormMessage>}

      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Holiday</th>
            {canManage && <th scope="col">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {data?.map((h) => (
            <tr key={h.id}>
              <td>{formatDay(h.date)}</td>
              <td>{h.name}</td>
              {canManage && (
                <td className="row-actions">
                  {h.date > today && (
                    <button type="button" className="button-quiet" onClick={() => remove(h)}>
                      Remove
                    </button>
                  )}
                </td>
              )}
            </tr>
          ))}
          {data?.length === 0 && (
            <tr>
              <td colSpan={canManage ? 3 : 2} className="empty-row">
                No holidays entered for {year}.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {canManage && (
        <AddHolidayForm
          onAdded={(text) => {
            setMessage({ kind: 'success', text });
            reload();
          }}
        />
      )}
      <DueDateChecker />
    </section>
  );
}

function AddHolidayForm({ onAdded }: { onAdded: (text: string) => void }) {
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = createHolidayRequestSchema.safeParse({ date, name });
    if (!parsed.success) {
      setError(new ApiError(400, 'Check the fields below', issuesFromZod(parsed.error)));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api('/holidays', { method: 'POST', body: parsed.data });
      setDate('');
      setName('');
      onAdded(`${parsed.data.name} added.`);
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit} noValidate>
      <h2>Add a holiday</h2>
      <p className="field-hint">
        For a special holiday the government announces during the year. Due dates that are already
        set do not move.
      </p>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <Field
        label="Date"
        type="date"
        value={date}
        onChange={(e) => setDate(e.target.value)}
        error={error?.issueFor('date')}
        required
      />
      <Field
        label="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={error?.issueFor('name')}
        required
      />
      <button type="submit" className="button-primary" disabled={busy}>
        {busy ? 'Saving…' : 'Add holiday'}
      </button>
    </form>
  );
}

/** Shows how the SLA calendar counts, for checking a due date by hand. */
function DueDateChecker() {
  const [from, setFrom] = useState('');
  const [days, setDays] = useState('1');
  const [result, setResult] = useState<DueDateResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setResult(null);
    if (!from) {
      setError(new ApiError(400, 'Choose a start date and time'));
      return;
    }
    // The input has no time zone; the calendar always works in Sri Lanka time.
    const query = new URLSearchParams({ from: `${from}:00+05:30`, days });
    try {
      setResult(await api<DueDateResponse>(`/calendar/due?${query}`));
    } catch (caught) {
      setError(toApiError(caught));
    }
  }

  return (
    <form className="card" onSubmit={submit} noValidate>
      <h2>Check a due date</h2>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <Field
        label="Start (Sri Lanka time)"
        type="datetime-local"
        value={from}
        onChange={(e) => setFrom(e.target.value)}
      />
      <Field
        label="SLA days"
        type="number"
        min={0}
        max={365}
        step="0.5"
        value={days}
        onChange={(e) => setDays(e.target.value)}
        error={error?.issueFor('days')}
      />
      <button type="submit" className="button-secondary">
        Calculate
      </button>
      {result && (
        <FormMessage kind="info">{`Due ${formatDateTime(result.dueAt)} (Sri Lanka time).`}</FormMessage>
      )}
    </form>
  );
}

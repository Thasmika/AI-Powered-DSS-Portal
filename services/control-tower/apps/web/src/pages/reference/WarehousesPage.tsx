import { type FormEvent, useState } from 'react';
import {
  createWarehouseRequestSchema,
  PERMISSIONS,
  siteHeadChangeRequestSchema,
  type WarehouseView,
} from '@dss/shared';
import { api, ApiError } from '../../api/client.ts';
import { issuesFromZod, toApiError, useApi } from '../../api/use-api.ts';
import { useCan } from '../../auth/auth-context.ts';
import { Field, FormMessage } from '../../components/Field.tsx';
import { FormActions } from '../../components/FormActions.tsx';
import { personLabel, usePeople } from './people.ts';

type Panel =
  | { kind: 'add' }
  | { kind: 'edit'; warehouse: WarehouseView }
  | { kind: 'siteHead'; warehouse: WarehouseView }
  | null;

/**
 * The warehouses (Step 3). An administrator adds and renames them; the DSS Manager
 * hands the Site Head role to someone else, with a reason, while the Site Head is away.
 */
export function WarehousesPage() {
  const can = useCan();
  const { data, error, reload } = useApi<WarehouseView[]>('/warehouses');
  const [panel, setPanel] = useState<Panel>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const canManage = can(PERMISSIONS.REFERENCE_MANAGE);
  const canSiteHead = can(PERMISSIONS.SITE_HEAD_CHANGE);

  function done(text: string) {
    setPanel(null);
    setNotice(text);
    reload();
  }

  function open(next: Panel) {
    setNotice(null);
    setPanel(next);
  }

  return (
    <section>
      <div className="page-header">
        <h1>Warehouses</h1>
        {canManage && (
          <button type="button" className="button-primary" onClick={() => open({ kind: 'add' })}>
            Add warehouse
          </button>
        )}
      </div>
      {notice && <FormMessage kind="success">{notice}</FormMessage>}
      {error && <FormMessage kind="error">{error.message}</FormMessage>}

      {panel?.kind === 'add' && <AddWarehouseForm onDone={done} onCancel={() => setPanel(null)} />}
      {panel?.kind === 'edit' && (
        <EditWarehouseForm
          key={panel.warehouse.id}
          warehouse={panel.warehouse}
          onDone={done}
          onCancel={() => setPanel(null)}
        />
      )}
      {panel?.kind === 'siteHead' && (
        <SiteHeadForm
          key={panel.warehouse.id}
          warehouse={panel.warehouse}
          onDone={done}
          onCancel={() => setPanel(null)}
        />
      )}

      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Code</th>
            <th scope="col">Name</th>
            <th scope="col">Site Head</th>
            <th scope="col">Status</th>
            {(canManage || canSiteHead) && <th scope="col">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {data?.map((w) => (
            <tr key={w.id}>
              <td>{w.code}</td>
              <td>{w.name}</td>
              <td>{w.siteHead?.fullName ?? 'Not set'}</td>
              <td>{w.isActive ? 'Active' : 'Inactive'}</td>
              {(canManage || canSiteHead) && (
                <td className="row-actions">
                  {canManage && (
                    <button
                      type="button"
                      className="button-quiet"
                      onClick={() => open({ kind: 'edit', warehouse: w })}
                    >
                      Edit
                    </button>
                  )}
                  {canSiteHead && (
                    <button
                      type="button"
                      className="button-quiet"
                      onClick={() => open({ kind: 'siteHead', warehouse: w })}
                    >
                      Change Site Head
                    </button>
                  )}
                </td>
              )}
            </tr>
          ))}
          {!data && !error && (
            <tr>
              <td colSpan={5} className="empty-row">
                Loading…
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

type FormProps = { onDone: (text: string) => void; onCancel: () => void };

function AddWarehouseForm({ onDone, onCancel }: FormProps) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = createWarehouseRequestSchema.safeParse({ code, name });
    if (!parsed.success) {
      setError(new ApiError(400, 'Check the fields below', issuesFromZod(parsed.error)));
      return;
    }
    setBusy(true);
    try {
      const created = await api<WarehouseView>('/warehouses', {
        method: 'POST',
        body: parsed.data,
      });
      onDone(`Warehouse ${created.code} added.`);
    } catch (caught) {
      setError(toApiError(caught));
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit} noValidate>
      <h2>Add warehouse</h2>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <Field
        label="Code"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        error={error?.issueFor('code')}
        hint="For example WH07. It starts every SOP ID of this warehouse and cannot change later."
        required
      />
      <Field
        label="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={error?.issueFor('name')}
        required
      />
      <FormActions busy={busy} label="Add warehouse" onCancel={onCancel} />
    </form>
  );
}

function EditWarehouseForm({
  warehouse,
  onDone,
  onCancel,
}: FormProps & { warehouse: WarehouseView }) {
  const [name, setName] = useState(warehouse.name);
  const [isActive, setIsActive] = useState(warehouse.isActive);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await api(`/warehouses/${warehouse.id}`, { method: 'PATCH', body: { name, isActive } });
      onDone(`Warehouse ${warehouse.code} saved.`);
    } catch (caught) {
      setError(toApiError(caught));
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit} noValidate>
      <h2>Edit {warehouse.code}</h2>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <Field
        label="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={error?.issueFor('name')}
        required
      />
      <label className="choice">
        <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
        <span>
          <strong>Active</strong>
          <span className="field-hint">An inactive warehouse cannot get new SOPs or clients.</span>
        </span>
      </label>
      <FormActions busy={busy} label="Save changes" onCancel={onCancel} />
    </form>
  );
}

function SiteHeadForm({ warehouse, onDone, onCancel }: FormProps & { warehouse: WarehouseView }) {
  const { data: people, error: peopleError } = usePeople();
  const [personId, setPersonId] = useState(warehouse.siteHead ? String(warehouse.siteHead.id) : '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = siteHeadChangeRequestSchema.safeParse({
      siteHeadUserId: personId ? Number(personId) : null,
      reason,
    });
    if (!parsed.success) {
      setError(new ApiError(400, 'Check the fields below', issuesFromZod(parsed.error)));
      return;
    }
    setBusy(true);
    try {
      await api(`/warehouses/${warehouse.id}/site-head`, { method: 'PUT', body: parsed.data });
      onDone(`Site Head of ${warehouse.code} changed. The change and reason are in the audit log.`);
    } catch (caught) {
      setError(toApiError(caught));
      setBusy(false);
    }
  }

  const shown = error ?? peopleError;

  return (
    <form className="card" onSubmit={submit} noValidate>
      <h2>Change Site Head of {warehouse.code}</h2>
      <p className="field-hint">
        The Site Head signs stage 5. Now: {warehouse.siteHead?.fullName ?? 'nobody'}.
      </p>
      {shown && <FormMessage kind="error">{shown.message}</FormMessage>}
      <div className={`field${error?.issueFor('siteHeadUserId') ? ' field-invalid' : ''}`}>
        <label htmlFor="site-head">New Site Head</label>
        <select id="site-head" value={personId} onChange={(e) => setPersonId(e.target.value)}>
          <option value="">Nobody</option>
          {people?.map((p) => (
            <option key={p.id} value={p.id}>
              {personLabel(p)}
            </option>
          ))}
        </select>
        {error?.issueFor('siteHeadUserId') && (
          <div className="field-error">{error.issueFor('siteHeadUserId')}</div>
        )}
      </div>
      <Field
        label="Reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        error={error?.issueFor('reason')}
        hint="For example: Site Head on leave until 30 November."
        required
      />
      <FormActions busy={busy} label="Change Site Head" onCancel={onCancel} />
    </form>
  );
}

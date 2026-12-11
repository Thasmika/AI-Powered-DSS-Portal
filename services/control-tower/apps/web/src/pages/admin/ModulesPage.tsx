import { type FormEvent, useState } from 'react';
import { type ModuleAdminView, updateModuleRequestSchema } from '@dss/shared';
import { api, ApiError } from '../../api/client.ts';
import { issuesFromZod, toApiError, useApi } from '../../api/use-api.ts';
import { useAuth } from '../../auth/auth-context.ts';
import { Field, FormMessage } from '../../components/Field.tsx';
import { FormActions } from '../../components/FormActions.tsx';

/**
 * The business modules of the Control Tower (PLT-02): their name and description in the
 * menu, their order, and whether they are switched on. Every change is in the audit log.
 */
export function ModulesPage() {
  const { data: modules, error, replace } = useApi<ModuleAdminView[]>('/modules/admin');
  const { refresh } = useAuth();
  const [editing, setEditing] = useState<ModuleAdminView | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function saved(module: ModuleAdminView) {
    replace(
      (modules ?? [])
        .map((m) => (m.key === module.key ? module : m))
        .sort((a, b) => a.sortOrder - b.sortOrder),
    );
    setEditing(null);
    setMessage(`${module.name} saved. The change is in the audit log.`);
    await refresh().catch(() => undefined);
  }

  return (
    <section>
      <h1>Modules</h1>
      <p className="field-hint">
        Each module has its own pages in the left menu. A module that is switched off disappears
        from the menu and its pages and data cannot be opened; nothing is deleted.
      </p>
      {message && <FormMessage kind="success">{message}</FormMessage>}
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Order</th>
            <th scope="col">Module</th>
            <th scope="col">Description</th>
            <th scope="col">Status</th>
            <th scope="col" className="numeric">
              Open work
            </th>
            <th scope="col">
              <span className="visually-hidden">Action</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {modules?.map((m) => (
            <tr key={m.key}>
              <td>{m.sortOrder}</td>
              <td>{m.name}</td>
              <td>{m.description ?? ''}</td>
              <td>
                <span className={`status status-${m.isEnabled ? 'ok' : 'muted'}`}>
                  {m.isEnabled ? 'Switched on' : 'Switched off'}
                </span>
              </td>
              <td className="numeric">{m.openItems}</td>
              <td>
                <button
                  type="button"
                  className="button-quiet"
                  onClick={() => {
                    setMessage(null);
                    setEditing(m);
                  }}
                >
                  Edit<span className="visually-hidden"> {m.name}</span>
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editing && (
        <ModuleForm
          key={editing.key}
          module={editing}
          onSaved={(m) => void saved(m)}
          onCancel={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function ModuleForm({
  module,
  onSaved,
  onCancel,
}: {
  module: ModuleAdminView;
  onSaved: (module: ModuleAdminView) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(module.name);
  const [description, setDescription] = useState(module.description ?? '');
  const [sortOrder, setSortOrder] = useState(String(module.sortOrder));
  const [isEnabled, setIsEnabled] = useState(module.isEnabled);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = updateModuleRequestSchema.safeParse({
      name,
      description,
      sortOrder: sortOrder.trim() === '' ? Number.NaN : Number(sortOrder),
      isEnabled,
    });
    if (!parsed.success) {
      setError(new ApiError(400, 'Check the fields below', issuesFromZod(parsed.error)));
      return;
    }
    setBusy(true);
    try {
      onSaved(
        await api<ModuleAdminView>(`/modules/${module.key}`, {
          method: 'PATCH',
          body: parsed.data,
        }),
      );
    } catch (caught) {
      setError(toApiError(caught));
      setBusy(false);
    }
  }

  const switchingOff = module.isEnabled && !isEnabled;

  return (
    <form className="card" onSubmit={submit} noValidate>
      <h2>Edit {module.name}</h2>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <Field
        label="Name in the menu"
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={error?.issueFor('name')}
        maxLength={100}
        required
      />
      <div className={`field${error?.issueFor('description') ? ' field-invalid' : ''}`}>
        <label htmlFor="module-description">Description</label>
        <textarea
          id="module-description"
          rows={3}
          maxLength={500}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        {error?.issueFor('description') && (
          <div className="field-error">{error.issueFor('description')}</div>
        )}
      </div>
      <Field
        label="Order in the menu"
        type="number"
        min={0}
        max={999}
        value={sortOrder}
        onChange={(e) => setSortOrder(e.target.value)}
        error={error?.issueFor('sortOrder')}
        hint="Lower numbers come first."
        required
      />
      <label className="checkbox">
        <input
          type="checkbox"
          checked={isEnabled}
          onChange={(e) => setIsEnabled(e.target.checked)}
        />
        Switched on
      </label>
      {switchingOff && (
        <FormMessage kind="info">
          Switching off hides the module from everyone.
          {module.openItems > 0 &&
            ` Its ${module.openItems} open work items stay as they are and come back when it is switched on again.`}
        </FormMessage>
      )}
      <FormActions busy={busy} label="Save changes" onCancel={onCancel} />
    </form>
  );
}

import { type FormEvent, useState } from 'react';
import {
  type CreateClientRequest,
  createClientRequestSchema,
  type WarehouseView,
} from '@dss/shared';
import { ApiError } from '../../api/client.ts';
import { issuesFromZod, toApiError, useApi } from '../../api/use-api.ts';
import { Field, FormMessage } from '../../components/Field.tsx';
import { FormActions } from '../../components/FormActions.tsx';
import { personLabel, usePeople } from './people.ts';

export type ClientFormValues = CreateClientRequest & { isActive: boolean };

/**
 * Code, name, MBD owner and warehouses, for both "Add client" and "Edit".
 * The code is fixed once the client exists, because SOP IDs use it (WH01-ABC).
 */
export function ClientForm({
  initial,
  isNew,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: ClientFormValues;
  isNew: boolean;
  submitLabel: string;
  onSubmit: (values: ClientFormValues) => Promise<void>;
  onCancel: () => void;
}) {
  const { data: owners, error: ownersError } = usePeople({ roleKey: 'MBD_MEMBER' });
  const { data: warehouses, error: warehousesError } = useApi<WarehouseView[]>('/warehouses');
  const [code, setCode] = useState(initial.code);
  const [name, setName] = useState(initial.name);
  const [ownerId, setOwnerId] = useState(
    initial.mbdOwnerUserId ? String(initial.mbdOwnerUserId) : '',
  );
  const [warehouseIds, setWarehouseIds] = useState<number[]>(initial.warehouseIds);
  const [isActive, setIsActive] = useState(initial.isActive);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = createClientRequestSchema.safeParse({
      code,
      name,
      mbdOwnerUserId: ownerId ? Number(ownerId) : null,
      warehouseIds,
    });
    if (!parsed.success) {
      setError(new ApiError(400, 'Check the fields below', issuesFromZod(parsed.error)));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ ...parsed.data, isActive });
    } catch (caught) {
      setError(toApiError(caught));
      setBusy(false);
    }
  }

  const issue = (field: string) => error?.issueFor(field);
  const loadError = ownersError ?? warehousesError;

  return (
    <form className="card card-wide" onSubmit={submit} noValidate>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      {loadError && <FormMessage kind="error">{loadError.message}</FormMessage>}
      <Field
        label="Client code"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        error={issue('code')}
        disabled={!isNew}
        hint={
          isNew
            ? 'For example ABC. It is part of the SOP ID (WH01-ABC) and cannot change later.'
            : 'The code is part of every SOP ID of this client, so it cannot change.'
        }
        required
      />
      <Field
        label="Client name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={issue('name')}
        required
      />
      <div className={`field${issue('mbdOwnerUserId') ? ' field-invalid' : ''}`}>
        <label htmlFor="client-owner">MBD owner</label>
        <select id="client-owner" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
          <option value="">Not set</option>
          {owners?.map((p) => (
            <option key={p.id} value={p.id}>
              {personLabel(p)}
            </option>
          ))}
        </select>
        <div className="field-hint">
          The MBD member who looks after this client. They see its SOPs.
        </div>
        {issue('mbdOwnerUserId') && <div className="field-error">{issue('mbdOwnerUserId')}</div>}
      </div>

      <fieldset className={`choice-group${issue('warehouseIds') ? ' field-invalid' : ''}`}>
        <legend>Warehouses</legend>
        <p className="field-hint">
          Each warehouse can have one SOP for this client, with one active version.
        </p>
        <div className="choice-columns">
          {warehouses?.map((w) => (
            <label key={w.id} className="choice">
              <input
                type="checkbox"
                checked={warehouseIds.includes(w.id)}
                onChange={(e) =>
                  setWarehouseIds(
                    e.target.checked
                      ? [...warehouseIds, w.id]
                      : warehouseIds.filter((id) => id !== w.id),
                  )
                }
              />
              <span>
                {w.code} {w.name}
                {!w.isActive && <span className="field-hint"> (inactive)</span>}
              </span>
            </label>
          ))}
        </div>
        {issue('warehouseIds') && <div className="field-error">{issue('warehouseIds')}</div>}
      </fieldset>

      {!isNew && (
        <label className="choice">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          <span>
            <strong>Active</strong>
            <span className="field-hint">An inactive client cannot get new SOPs.</span>
          </span>
        </label>
      )}

      <FormActions busy={busy} label={submitLabel} onCancel={onCancel} />
    </form>
  );
}

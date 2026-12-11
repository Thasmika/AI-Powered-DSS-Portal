import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  type ClientListResponse,
  createSopRequestSchema,
  GENERAL_SOP_WORD,
  SOP_LEVEL_LABELS,
  SOP_LEVELS,
  type SopDetail,
  type SopLevel,
  sopCode,
  TEAM_KEYS,
  type WarehouseView,
} from '@dss/shared';
import { api, ApiError } from '../../api/client.ts';
import { issuesFromZod, toApiError, useApi } from '../../api/use-api.ts';
import { Field, FormMessage } from '../../components/Field.tsx';
import { FormActions } from '../../components/FormActions.tsx';
import { personLabel, usePeople } from '../reference/people.ts';
import { Breadcrumb } from '../../components/Breadcrumb';

/**
 * Registers an SOP (FR-SOP-01). The SOP ID comes from the warehouse and client
 * (WH01-ABC) or WH01-General; each slot has one SOP with many versions (A-32).
 */
export function SopCreatePage() {
  const navigate = useNavigate();
  const { data: warehouses } = useApi<WarehouseView[]>('/warehouses');
  const { data: owners, error: ownersError } = usePeople({ teamKey: TEAM_KEYS.DSS });
  const [level, setLevel] = useState<SopLevel>('CLIENT');
  const [warehouseId, setWarehouseId] = useState('');
  const [clientId, setClientId] = useState('');
  const [title, setTitle] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [clause, setClause] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const { data: clients } = useApi<ClientListResponse>(
    warehouseId && level === 'CLIENT'
      ? `/clients?warehouseId=${warehouseId}&active=true&pageSize=500&sort=code`
      : null,
  );
  const activeWarehouses = (warehouses ?? []).filter((w) => w.isActive);
  const warehouse = activeWarehouses.find((w) => String(w.id) === warehouseId);
  const client = clients?.items.find((c) => String(c.id) === clientId);
  const previewCode = warehouse
    ? sopCode(warehouse.code, level === 'CLIENT' ? (client?.code ?? 'ABC') : null)
    : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = createSopRequestSchema.safeParse({
      level,
      warehouseId: Number(warehouseId) || 0,
      clientId: level === 'CLIENT' && clientId ? Number(clientId) : null,
      title,
      ownerUserId: Number(ownerId) || 0,
      agreementClauseRef: clause,
    });
    if (!parsed.success) {
      setError(new ApiError(400, 'Check the fields below', issuesFromZod(parsed.error)));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const sop = await api<SopDetail>('/sops', { method: 'POST', body: parsed.data });
      navigate(`/sops/${sop.id}`, {
        state: { notice: `${sop.code} registered with version 1, draft 1.` },
      });
    } catch (caught) {
      setError(toApiError(caught));
      setBusy(false);
    }
  }

  const issue = (field: string) => error?.issueFor(field);
  const invalid = (field: string) => `field${issue(field) ? ' field-invalid' : ''}`;

  return (
    <section>
      <Breadcrumb to="/sops" label="SOP library">
        Register SOP
      </Breadcrumb>
      <h1>Register SOP</h1>
      <form className="card card-wide" onSubmit={submit} noValidate>
        {error && <FormMessage kind="error">{error.message}</FormMessage>}
        {ownersError && <FormMessage kind="error">{ownersError.message}</FormMessage>}

        <fieldset className="choice-group">
          <legend>Level</legend>
          {SOP_LEVELS.map((value) => (
            <label key={value} className="choice">
              <input
                type="radio"
                name="sop-level"
                checked={level === value}
                onChange={() => {
                  setLevel(value);
                  setClientId('');
                }}
              />
              <span>
                <strong>{SOP_LEVEL_LABELS[value]}</strong>
                <span className="field-hint">
                  {value === 'CLIENT'
                    ? 'One SOP for one client at one warehouse, for example WH01-ABC.'
                    : `One ${GENERAL_SOP_WORD} SOP per warehouse for work shared by all clients.`}
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        <div className={invalid('warehouseId')}>
          <label htmlFor="sop-warehouse">Warehouse</label>
          <select
            id="sop-warehouse"
            value={warehouseId}
            onChange={(e) => {
              setWarehouseId(e.target.value);
              setClientId('');
            }}
          >
            <option value="">Choose a warehouse</option>
            {activeWarehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} {w.name}
              </option>
            ))}
          </select>
          {issue('warehouseId') && <div className="field-error">{issue('warehouseId')}</div>}
        </div>

        {level === 'CLIENT' && (
          <div className={invalid('clientId')}>
            <label htmlFor="sop-client">Client</label>
            <select
              id="sop-client"
              value={clientId}
              disabled={!warehouseId}
              onChange={(e) => setClientId(e.target.value)}
            >
              <option value="">
                {warehouseId ? 'Choose a client' : 'Choose the warehouse first'}
              </option>
              {clients?.items.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} {c.name}
                </option>
              ))}
            </select>
            <div className="field-hint">
              Only clients served by this warehouse are listed. Link more on the client page.
            </div>
            {issue('clientId') && <div className="field-error">{issue('clientId')}</div>}
          </div>
        )}

        <Field
          label="Title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          error={issue('title')}
          hint="For example Inbound receiving. It is also the document file name."
          required
        />

        <div className={invalid('ownerUserId')}>
          <label htmlFor="sop-owner">SOP owner</label>
          <select id="sop-owner" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">Choose a DSS team member</option>
            {owners?.map((p) => (
              <option key={p.id} value={p.id}>
                {personLabel(p)}
              </option>
            ))}
          </select>
          {issue('ownerUserId') && <div className="field-error">{issue('ownerUserId')}</div>}
        </div>

        <Field
          label="Agreement clause (optional)"
          value={clause}
          onChange={(e) => setClause(e.target.value)}
          error={issue('agreementClauseRef')}
          hint="The clause of the client agreement this SOP covers, if any."
        />

        {previewCode && (
          <FormMessage kind="info">{`The SOP ID will be ${previewCode}.`}</FormMessage>
        )}
        <FormActions busy={busy} label="Register SOP" onCancel={() => navigate('/sops')} />
      </form>
    </section>
  );
}

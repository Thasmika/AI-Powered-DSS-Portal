import { useState } from 'react';
import { useLocation, useParams } from 'react-router';
import { type ClientView, PERMISSIONS } from '@dss/shared';
import { api } from '../../api/client.ts';
import { useApi } from '../../api/use-api.ts';
import { useCan } from '../../auth/auth-context.ts';
import { FormMessage } from '../../components/Field.tsx';
import { NotFoundPage } from '../SimplePages.tsx';
import { ClientForm, type ClientFormValues } from './ClientForm.tsx';
import { Breadcrumb } from '../../components/Breadcrumb';

/** A fresh page for each client, so an open edit form never carries over. */
export function ClientDetailRoute() {
  const { id } = useParams();
  return <ClientDetailPage key={id} id={Number(id)} />;
}

function ClientDetailPage({ id }: { id: number }) {
  const location = useLocation();
  const can = useCan();
  const valid = Number.isInteger(id) && id > 0;
  const { data: client, error, replace } = useApi<ClientView>(valid ? `/clients/${id}` : null);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(
    () => (location.state as { notice?: string } | null)?.notice ?? null,
  );

  // Out of scope answers 404 as well, so a person cannot tell which clients exist.
  if (!valid || error?.status === 404) return <NotFoundPage />;
  if (error) return <FormMessage kind="error">{error.message}</FormMessage>;
  if (!client) return <p>Loading…</p>;

  async function save({ code: _code, warehouseIds, ...changes }: ClientFormValues) {
    let saved = await api<ClientView>(`/clients/${client!.id}`, { method: 'PATCH', body: changes });
    const before = client!.warehouses.map((w) => w.id).sort();
    if (before.join() !== [...warehouseIds].sort().join()) {
      saved = await api<ClientView>(`/clients/${client!.id}/warehouses`, {
        method: 'PUT',
        body: { warehouseIds },
      });
    }
    replace(saved);
    setEditing(false);
    setNotice('Changes saved.');
  }

  return (
    <section>
      <Breadcrumb to="/clients" label="Clients">
        {client.code}
      </Breadcrumb>
      <div className="page-header">
        <h1>
          {client.code} {client.name}
        </h1>
      </div>
      {notice && <FormMessage kind="success">{notice}</FormMessage>}

      {editing ? (
        <ClientForm
          initial={{
            code: client.code,
            name: client.name,
            mbdOwnerUserId: client.mbdOwner?.id ?? null,
            warehouseIds: client.warehouses.map((w) => w.id),
            isActive: client.isActive,
          }}
          isNew={false}
          submitLabel="Save changes"
          onSubmit={save}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <>
          <dl className="details">
            <dt>Code</dt>
            <dd>{client.code}</dd>
            <dt>Name</dt>
            <dd>{client.name}</dd>
            <dt>MBD owner</dt>
            <dd>{client.mbdOwner?.fullName ?? 'Not set'}</dd>
            <dt>Warehouses</dt>
            <dd>{client.warehouses.map((w) => `${w.code} ${w.name}`).join(', ') || 'None yet'}</dd>
            <dt>Status</dt>
            <dd>{client.isActive ? 'Active' : 'Inactive'}</dd>
          </dl>
          {can(PERMISSIONS.CLIENTS_MANAGE) && (
            <div className="action-bar">
              <button
                type="button"
                className="button-primary"
                onClick={() => {
                  setNotice(null);
                  setEditing(true);
                }}
              >
                Edit
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

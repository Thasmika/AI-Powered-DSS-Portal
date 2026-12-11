import { useNavigate } from 'react-router';
import type { ClientView } from '@dss/shared';
import { api } from '../../api/client.ts';
import { ClientForm, type ClientFormValues } from './ClientForm.tsx';
import { Breadcrumb } from '../../components/Breadcrumb';

export function ClientCreatePage() {
  const navigate = useNavigate();

  async function create({ isActive: _isActive, ...values }: ClientFormValues) {
    const client = await api<ClientView>('/clients', { method: 'POST', body: values });
    navigate(`/clients/${client.id}`, { state: { notice: `Client ${client.code} added.` } });
  }

  return (
    <section>
      <Breadcrumb to="/clients" label="Clients">
        Add client
      </Breadcrumb>
      <h1>Add client</h1>
      <ClientForm
        initial={{ code: '', name: '', mbdOwnerUserId: null, warehouseIds: [], isActive: true }}
        isNew
        submitLabel="Add client"
        onSubmit={create}
        onCancel={() => navigate('/clients')}
      />
    </section>
  );
}

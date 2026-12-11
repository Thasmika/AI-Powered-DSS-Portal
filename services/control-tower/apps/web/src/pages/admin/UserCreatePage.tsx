import { useNavigate } from 'react-router';
import { PERMISSIONS, TEAM_KEYS, type UserDetail } from '@dss/shared';
import { api } from '../../api/client.ts';
import { useCan } from '../../auth/auth-context.ts';
import { FormMessage } from '../../components/Field.tsx';
import { useUserFormLists } from './form-lists.ts';
import { UserForm, type UserFormValues } from './UserForm.tsx';
import { Breadcrumb } from '../../components/Breadcrumb';

const EMPTY: UserFormValues = {
  email: '',
  fullName: '',
  teamKey: TEAM_KEYS.DSS,
  roleKeys: [],
  warehouseIds: [],
};

/** Creates the account; the worker then e-mails the invite link (9.1). */
export function UserCreatePage() {
  const can = useCan();
  const navigate = useNavigate();
  const { lists, error } = useUserFormLists(true);

  async function create(values: UserFormValues) {
    const user = await api<UserDetail>('/users', { method: 'POST', body: values });
    navigate(`/admin/users/${user.id}`, {
      state: { notice: `${user.fullName} was added. The invite e-mail is on its way.` },
    });
  }

  return (
    <section>
      <Breadcrumb to="/admin/users" label="Users">
        Add user
      </Breadcrumb>
      <h1>Add user</h1>
      <p className="lead">The person receives an e-mail with a link to choose their password.</p>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      {!lists && !error && <p>Loading…</p>}
      {lists && (
        <UserForm
          initial={EMPTY}
          {...lists}
          canAssignPrivileged={can(PERMISSIONS.USERS_ASSIGN_PRIVILEGED_ROLES)}
          submitLabel="Add user and send invite"
          onSubmit={create}
          onCancel={() => navigate('/admin/users')}
        />
      )}
    </section>
  );
}

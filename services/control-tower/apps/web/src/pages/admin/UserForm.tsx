import { type FormEvent, useState } from 'react';
import {
  type CreateUserRequest,
  createUserRequestSchema,
  PRIVILEGED_ROLES,
  type RoleKey,
  type RoleView,
  seesAllWarehouses,
  type TeamKey,
  type TeamView,
  type WarehouseView,
} from '@dss/shared';
import { ApiError } from '../../api/client.ts';
import { issuesFromZod, toApiError } from '../../api/use-api.ts';
import { Field, FormMessage } from '../../components/Field.tsx';

export type UserFormValues = CreateUserRequest;

/**
 * E-mail, name, team, roles and warehouses, for both "Add user" and "Edit"
 * (12.1). Checked with the same schema as the API before sending.
 */
export function UserForm({
  initial,
  teams,
  roles,
  warehouses,
  canAssignPrivileged,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: UserFormValues;
  teams: TeamView[];
  roles: RoleView[];
  warehouses: WarehouseView[];
  canAssignPrivileged: boolean;
  submitLabel: string;
  onSubmit: (values: UserFormValues) => Promise<void>;
  onCancel: () => void;
}) {
  const [email, setEmail] = useState(initial.email);
  const [fullName, setFullName] = useState(initial.fullName);
  const [teamKey, setTeamKey] = useState<TeamKey>(initial.teamKey);
  const [roleKeys, setRoleKeys] = useState<RoleKey[]>(initial.roleKeys);
  const [warehouseIds, setWarehouseIds] = useState<number[]>(initial.warehouseIds);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const allWarehouses = seesAllWarehouses(roleKeys, teamKey);

  function toggle<T>(list: T[], value: T, on: boolean): T[] {
    return on ? [...list, value] : list.filter((item) => item !== value);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = createUserRequestSchema.safeParse({
      email,
      fullName,
      teamKey,
      roleKeys,
      // A person who sees every warehouse keeps their old list untouched; it is ignored for scope.
      warehouseIds: allWarehouses ? initial.warehouseIds : warehouseIds,
    });
    if (!parsed.success) {
      setError(
        new ApiError(400, 'Some fields are missing or invalid', issuesFromZod(parsed.error)),
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(parsed.data);
    } catch (caught) {
      setError(toApiError(caught));
      setBusy(false);
    }
  }

  const issue = (field: string) => error?.issueFor(field);

  return (
    <form className="card card-wide" onSubmit={submit} noValidate>
      {error && <FormMessage kind="error">{error.message}</FormMessage>}
      <Field
        label="E-mail"
        type="email"
        autoComplete="off"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={issue('email')}
        hint="The invite and reset links go to this address."
        required
      />
      <Field
        label="Full name"
        autoComplete="off"
        value={fullName}
        onChange={(e) => setFullName(e.target.value)}
        error={issue('fullName')}
        required
      />
      <div className={`field${issue('teamKey') ? ' field-invalid' : ''}`}>
        <label htmlFor="user-team">Team</label>
        <select
          id="user-team"
          value={teamKey}
          onChange={(e) => setTeamKey(e.target.value as TeamKey)}
        >
          {teams.map((team) => (
            <option key={team.key} value={team.key}>
              {team.name}
            </option>
          ))}
        </select>
        {issue('teamKey') && <div className="field-error">{issue('teamKey')}</div>}
      </div>

      <fieldset className={`choice-group${issue('roleKeys') ? ' field-invalid' : ''}`}>
        <legend>Roles</legend>
        {roles.map((role) => {
          const key = role.key as RoleKey;
          const locked = PRIVILEGED_ROLES.includes(key) && !canAssignPrivileged;
          return (
            <label key={key} className="choice">
              <input
                type="checkbox"
                checked={roleKeys.includes(key)}
                disabled={locked}
                onChange={(e) => setRoleKeys(toggle(roleKeys, key, e.target.checked))}
              />
              <span>
                <strong>{role.name}</strong>
                <span className="field-hint">
                  {locked ? 'Only an administrator can give this role. ' : ''}
                  {role.description}
                </span>
              </span>
            </label>
          );
        })}
        {issue('roleKeys') && <div className="field-error">{issue('roleKeys')}</div>}
      </fieldset>

      <fieldset className={`choice-group${issue('warehouseIds') ? ' field-invalid' : ''}`}>
        <legend>Warehouses</legend>
        {allWarehouses ? (
          <p className="field-hint">These roles see every warehouse, so no list is needed.</p>
        ) : (
          <>
            <p className="field-hint">The person only sees SOPs and tasks of these warehouses.</p>
            <div className="choice-columns">
              {warehouses.map((w) => (
                <label key={w.id} className="choice">
                  <input
                    type="checkbox"
                    checked={warehouseIds.includes(w.id)}
                    onChange={(e) => setWarehouseIds(toggle(warehouseIds, w.id, e.target.checked))}
                  />
                  <span>
                    {w.code} {w.name}
                    {!w.isActive && <span className="field-hint"> (inactive)</span>}
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
        {issue('warehouseIds') && <div className="field-error">{issue('warehouseIds')}</div>}
      </fieldset>

      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? 'Saving…' : submitLabel}
        </button>
        <button type="button" className="button-secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

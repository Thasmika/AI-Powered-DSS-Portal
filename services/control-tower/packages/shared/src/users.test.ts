import { describe, expect, it } from 'vitest';
import { permissionsForRoles } from './access.js';
import {
  createUserRequestSchema,
  mayChangeUser,
  updateUserRequestSchema,
  userListQuerySchema,
  userStatus,
} from './users.js';

const now = new Date('2026-11-15T10:00:00Z');

describe('userStatus', () => {
  it('shows Disabled first, then Locked, then Invited', () => {
    const locked = new Date('2026-11-15T10:10:00Z');
    expect(userStatus({ isActive: false, passwordHash: null, lockedUntil: locked }, now)).toBe(
      'DISABLED',
    );
    expect(userStatus({ isActive: true, passwordHash: 'x', lockedUntil: locked }, now)).toBe(
      'LOCKED',
    );
    expect(userStatus({ isActive: true, passwordHash: null, lockedUntil: null }, now)).toBe(
      'INVITED',
    );
    expect(userStatus({ isActive: true, passwordHash: 'x', lockedUntil: now }, now)).toBe('ACTIVE');
  });
});

describe('mayChangeUser', () => {
  const manager = permissionsForRoles(['DSS_MANAGER']);
  const admin = permissionsForRoles(['ADMIN']);
  const member = permissionsForRoles(['DSS_MEMBER']);

  it('lets a DSS Manager change ordinary accounts', () => {
    expect(
      mayChangeUser(manager, {
        currentRoles: ['OPS_MEMBER'],
        newRoles: ['OPS_MEMBER', 'TEAM_MANAGER'],
      }),
    ).toBe(true);
  });

  it('stops a DSS Manager from changing or creating privileged accounts', () => {
    expect(mayChangeUser(manager, { currentRoles: ['ADMIN'] })).toBe(false);
    expect(mayChangeUser(manager, { currentRoles: ['DSS_MANAGER'] })).toBe(false);
    expect(mayChangeUser(manager, { currentRoles: [], newRoles: ['DSS_MANAGER'] })).toBe(false);
  });

  it('lets an ADMIN change anyone, and nobody without users.manage', () => {
    expect(mayChangeUser(admin, { currentRoles: ['ADMIN'], newRoles: ['DSS_MANAGER'] })).toBe(true);
    expect(mayChangeUser(member, { currentRoles: ['OPS_MEMBER'] })).toBe(false);
  });
});

describe('user request schemas', () => {
  it('lower-cases the e-mail and defaults warehouses to none', () => {
    const parsed = createUserRequestSchema.parse({
      email: ' New.Person@Example.com',
      fullName: ' New Person ',
      teamKey: 'OPS',
      roleKeys: ['OPS_MEMBER'],
    });
    expect(parsed).toMatchObject({
      email: 'new.person@example.com',
      fullName: 'New Person',
      warehouseIds: [],
    });
  });

  it('refuses repeated roles, unknown roles and empty updates', () => {
    const base = { email: 'a@example.com', fullName: 'A', teamKey: 'OPS' };
    expect(
      createUserRequestSchema.safeParse({ ...base, roleKeys: ['OPS_MEMBER', 'OPS_MEMBER'] })
        .success,
    ).toBe(false);
    expect(createUserRequestSchema.safeParse({ ...base, roleKeys: ['SUPERUSER'] }).success).toBe(
      false,
    );
    expect(updateUserRequestSchema.safeParse({}).success).toBe(false);
  });

  it('reads list filters from query text', () => {
    expect(userListQuerySchema.parse({ active: 'false', page: '2' })).toMatchObject({
      active: false,
      page: 2,
      pageSize: 25,
      sort: 'name',
    });
  });
});

import { describe, expect, it } from 'vitest';
import {
  clientScopeKind,
  PERMISSIONS,
  permissionsForRoles,
  seesAllWarehouses,
  sopScopeKind,
} from './access.js';
import { loginRequestSchema } from './auth.js';
import { computeEffectiveReports, REPORTS } from './reports.js';

describe('computeEffectiveReports', () => {
  const activeReportKeys = ['register', 'audit', 'users', 'cycle'];

  it('starts from the role defaults', () => {
    expect(
      computeEffectiveReports({
        activeReportKeys,
        roleDefaultKeys: ['register', 'cycle'],
        userOverrides: [],
      }),
    ).toEqual(['cycle', 'register']);
  });

  it('adds GRANT and removes REVOKE', () => {
    expect(
      computeEffectiveReports({
        activeReportKeys,
        roleDefaultKeys: ['register', 'cycle'],
        userOverrides: [
          { reportKey: 'audit', effect: 'GRANT' },
          { reportKey: 'cycle', effect: 'REVOKE' },
        ],
      }),
    ).toEqual(['audit', 'register']);
  });

  it('never returns an inactive report', () => {
    expect(
      computeEffectiveReports({
        activeReportKeys: ['register'],
        roleDefaultKeys: ['register', 'weekly'],
        userOverrides: [{ reportKey: 'aging', effect: 'GRANT' }],
      }),
    ).toEqual(['register']);
  });
});

describe('loginRequestSchema', () => {
  it('trims and lower-cases the e-mail', () => {
    const parsed = loginRequestSchema.parse({ email: '  Name@EFL.Global ', password: 'x' });
    expect(parsed.email).toBe('name@efl.global');
  });

  it('rejects unknown fields and bad e-mails', () => {
    expect(
      loginRequestSchema.safeParse({ email: 'a@b.co', password: 'x', admin: true }).success,
    ).toBe(false);
    expect(loginRequestSchema.safeParse({ email: 'not-an-email', password: 'x' }).success).toBe(
      false,
    );
  });
});

describe('permissionsForRoles', () => {
  it('gives an OPS member only viewing of warehouses, clients and SOPs', () => {
    expect(permissionsForRoles(['OPS_MEMBER'])).toEqual(
      [PERMISSIONS.CLIENTS_VIEW, PERMISSIONS.SOPS_VIEW, PERMISSIONS.WAREHOUSES_VIEW].sort(),
    );
  });

  it('lets only DSS roles register SOPs', () => {
    for (const role of ['ADMIN', 'DSS_MANAGER', 'DSS_MEMBER']) {
      expect(permissionsForRoles([role])).toContain(PERMISSIONS.SOPS_MANAGE);
    }
    for (const role of ['MBD_MEMBER', 'OPS_MEMBER', 'TEAM_MANAGER', 'REVIEWER']) {
      expect(permissionsForRoles([role])).not.toContain(PERMISSIONS.SOPS_MANAGE);
    }
  });

  it('lets the DSS Manager change Site Heads and clients but not warehouses or holidays', () => {
    const manager = permissionsForRoles(['DSS_MANAGER']);
    expect(manager).toContain(PERMISSIONS.SITE_HEAD_CHANGE);
    expect(manager).toContain(PERMISSIONS.CLIENTS_MANAGE);
    expect(manager).not.toContain(PERMISSIONS.REFERENCE_MANAGE);
  });

  it('lets only ADMIN assign privileged roles', () => {
    expect(permissionsForRoles(['DSS_MANAGER'])).not.toContain(
      PERMISSIONS.USERS_ASSIGN_PRIVILEGED_ROLES,
    );
    expect(permissionsForRoles(['ADMIN'])).toContain(PERMISSIONS.USERS_ASSIGN_PRIVILEGED_ROLES);
  });

  it('combines several roles without duplicates', () => {
    const combined = permissionsForRoles(['DSS_MEMBER', 'DSS_MANAGER']);
    expect(combined).toContain(PERMISSIONS.USERS_MANAGE);
    expect(new Set(combined).size).toBe(combined.length);
  });

  it('ignores unknown role keys', () => {
    expect(permissionsForRoles(['NOT_A_ROLE'])).toEqual([]);
  });
});

describe('seesAllWarehouses', () => {
  it('is true for DSS, MBD, DSS Manager and admin', () => {
    for (const role of ['ADMIN', 'DSS_MANAGER', 'DSS_MEMBER', 'MBD_MEMBER']) {
      expect(seesAllWarehouses([role], 'DSS')).toBe(true);
    }
  });

  it('is false for OPS members, OPS team managers and reviewers', () => {
    expect(seesAllWarehouses(['OPS_MEMBER'], 'OPS')).toBe(false);
    expect(seesAllWarehouses(['TEAM_MANAGER'], 'OPS')).toBe(false);
    expect(seesAllWarehouses(['REVIEWER'], 'REVIEWERS')).toBe(false);
  });

  it('treats an MBD team manager like an MBD member', () => {
    expect(seesAllWarehouses(['TEAM_MANAGER'], 'MBD')).toBe(true);
  });
});

describe('clientScopeKind (D5, A-29)', () => {
  it('gives DSS, the DSS Manager and the administrator every client', () => {
    for (const role of ['ADMIN', 'DSS_MANAGER', 'DSS_MEMBER']) {
      expect(clientScopeKind([role], 'DSS')).toBe('ALL');
    }
  });

  it('limits an MBD member to own clients and an MBD team manager to the MBD team', () => {
    expect(clientScopeKind(['MBD_MEMBER'], 'MBD')).toBe('OWN');
    expect(clientScopeKind(['TEAM_MANAGER'], 'MBD')).toBe('MBD_TEAM');
    expect(clientScopeKind(['TEAM_MANAGER', 'MBD_MEMBER'], 'MBD')).toBe('MBD_TEAM');
  });

  it('gives OPS, OPS team managers and reviewers the clients of their warehouses', () => {
    expect(clientScopeKind(['OPS_MEMBER'], 'OPS')).toBe('WAREHOUSES');
    expect(clientScopeKind(['TEAM_MANAGER'], 'OPS')).toBe('WAREHOUSES');
    expect(clientScopeKind(['REVIEWER'], 'REVIEWERS')).toBe('WAREHOUSES');
  });
});

describe('sopScopeKind', () => {
  it('follows the client scope for every role but a reviewer only', () => {
    expect(sopScopeKind(['DSS_MEMBER'], 'DSS')).toBe('ALL');
    expect(sopScopeKind(['MBD_MEMBER'], 'MBD')).toBe('OWN');
    expect(sopScopeKind(['TEAM_MANAGER'], 'MBD')).toBe('MBD_TEAM');
    expect(sopScopeKind(['OPS_MEMBER'], 'OPS')).toBe('WAREHOUSES');
  });

  it('limits a person who is only a reviewer to nominated SOPs', () => {
    expect(sopScopeKind(['REVIEWER'], 'REVIEWERS')).toBe('NOMINATED');
    expect(sopScopeKind(['REVIEWER', 'OPS_MEMBER'], 'OPS')).toBe('WAREHOUSES');
  });
});

describe('report defaults', () => {
  it('has the 17 outputs with unique keys', () => {
    expect(REPORTS).toHaveLength(17);
    expect(new Set(REPORTS.map((report) => report.key)).size).toBe(17);
  });

  it('keeps audit log and user access exports with DSS Manager and admin only', () => {
    for (const key of ['audit', 'users']) {
      const report = REPORTS.find((r) => r.key === key);
      expect([...(report?.defaultRoles ?? [])].sort()).toEqual(['ADMIN', 'DSS_MANAGER']);
    }
  });
});

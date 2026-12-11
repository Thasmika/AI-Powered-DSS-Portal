/**
 * Roles, teams and permissions (Decision Log section 3, Step 2 guide section 8).
 * Screens and API routes check permissions, never role names directly.
 */

export const ROLE_KEYS = {
  ADMIN: 'ADMIN',
  DSS_MANAGER: 'DSS_MANAGER',
  DSS_MEMBER: 'DSS_MEMBER',
  MBD_MEMBER: 'MBD_MEMBER',
  OPS_MEMBER: 'OPS_MEMBER',
  TEAM_MANAGER: 'TEAM_MANAGER',
  REVIEWER: 'REVIEWER',
} as const;

export type RoleKey = (typeof ROLE_KEYS)[keyof typeof ROLE_KEYS];

export interface RoleDefinition {
  key: RoleKey;
  name: string;
  description: string;
}

export const ROLES: readonly RoleDefinition[] = [
  {
    key: ROLE_KEYS.ADMIN,
    name: 'System administrator',
    description: 'Users, roles, reference data, modules, workflows, SLA values and settings',
  },
  {
    key: ROLE_KEYS.DSS_MANAGER,
    name: 'DSS Manager',
    description:
      'Department management: all dashboards, user accounts, report access, approvals and escalations',
  },
  {
    key: ROLE_KEYS.DSS_MEMBER,
    name: 'DSS member / SOP owner',
    description: 'Registers SOPs and runs stages 1, 2, 3 and 6',
  },
  {
    key: ROLE_KEYS.MBD_MEMBER,
    name: 'MBD member',
    description: 'Client confirmation (stage 4) and addendum (stage 7) for own clients',
  },
  {
    key: ROLE_KEYS.OPS_MEMBER,
    name: 'OPS member',
    description: 'View own warehouses; stage 5 acknowledgement when Site Head of the warehouse',
  },
  {
    key: ROLE_KEYS.TEAM_MANAGER,
    name: 'Team manager',
    description: "View only: own team's tasks, workload and aging",
  },
  {
    key: ROLE_KEYS.REVIEWER,
    name: 'Internal reviewer',
    description: 'Review, comment, approve or reject nominated SOPs at stage 3',
  },
];

/** Roles that only an ADMIN may give or take away (N-06). */
export const PRIVILEGED_ROLES: readonly RoleKey[] = [ROLE_KEYS.ADMIN, ROLE_KEYS.DSS_MANAGER];

/** Holding any of these roles means the person sees every warehouse (section 8.3). */
export const ALL_WAREHOUSE_ROLES: readonly RoleKey[] = [
  ROLE_KEYS.ADMIN,
  ROLE_KEYS.DSS_MANAGER,
  ROLE_KEYS.DSS_MEMBER,
  ROLE_KEYS.MBD_MEMBER,
];

export const TEAM_KEYS = {
  DSS: 'DSS',
  MBD: 'MBD',
  OPS: 'OPS',
  REVIEWERS: 'REVIEWERS',
} as const;

export type TeamKey = (typeof TEAM_KEYS)[keyof typeof TEAM_KEYS];

export const TEAMS: readonly { key: TeamKey; name: string }[] = [
  { key: TEAM_KEYS.DSS, name: 'DSS' },
  { key: TEAM_KEYS.MBD, name: 'MBD' },
  { key: TEAM_KEYS.OPS, name: 'OPS' },
  { key: TEAM_KEYS.REVIEWERS, name: 'Internal reviewers' },
];

export const PERMISSIONS = {
  USERS_VIEW: 'users.view',
  USERS_MANAGE: 'users.manage',
  USERS_ASSIGN_PRIVILEGED_ROLES: 'users.assignPrivilegedRoles',
  REPORT_GRANTS_MANAGE: 'reportGrants.manage',
  WAREHOUSES_VIEW: 'warehouses.view',
  SYSTEM_STATUS: 'system.status',
  SETTINGS_MANAGE: 'settings.manage',
  /** Warehouses, holidays and team leads (Step 3). */
  REFERENCE_MANAGE: 'reference.manage',
  /** The temporary Site Head change of section 3.1. */
  SITE_HEAD_CHANGE: 'warehouses.siteHead',
  CLIENTS_VIEW: 'clients.view',
  /** Clients, their warehouses and their MBD owner. */
  CLIENTS_MANAGE: 'clients.manage',
  /** The SOP register and SOP details, within the SOP scope (Step 4). */
  SOPS_VIEW: 'sops.view',
  /** Register SOPs, edit their details and upload SOP documents (DSS, BRS 2.1). */
  SOPS_MANAGE: 'sops.manage',
  /** Template, upload, dry run and commit of the SOP register import (C-11, Step 5). */
  IMPORTS_MANAGE: 'imports.manage',
  /** Signs off the import totals (C-11): the DSS Manager. */
  IMPORTS_SIGN_OFF: 'imports.signOff',
  /** Workflow definitions: stages, teams, SLA days and evidence (PLT-03, PLT-13). */
  WORKFLOWS_MANAGE: 'workflows.manage',
  /** Change the SLA group of settings only; SETTINGS_MANAGE covers every group. */
  SLA_SETTINGS_MANAGE: 'settings.sla.manage',
  /** Reassigns a stage within its owning team (B-14): the DSS Manager only. */
  TASKS_REASSIGN: 'tasks.reassign',
  /** The wording of notices and whether they go in-app and by e-mail (Step 8). */
  NOTIFICATIONS_MANAGE: 'notifications.manage',
  /** Backup, then delete, the files of old obsolete versions (B-07). */
  FILES_PURGE: 'files.purge',
  /** Name, description, order and on or off of each module (PLT-02). */
  MODULES_MANAGE: 'modules.manage',
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

const P = PERMISSIONS;

/** Which permissions each role gives. A person's permissions are the union over all their roles. */
export const ROLE_PERMISSIONS: Record<RoleKey, readonly Permission[]> = {
  ADMIN: [
    P.USERS_VIEW,
    P.USERS_MANAGE,
    P.USERS_ASSIGN_PRIVILEGED_ROLES,
    P.REPORT_GRANTS_MANAGE,
    P.WAREHOUSES_VIEW,
    P.SYSTEM_STATUS,
    P.SETTINGS_MANAGE,
    P.REFERENCE_MANAGE,
    P.SITE_HEAD_CHANGE,
    P.CLIENTS_VIEW,
    P.CLIENTS_MANAGE,
    P.SOPS_VIEW,
    P.SOPS_MANAGE,
    P.IMPORTS_MANAGE,
    P.IMPORTS_SIGN_OFF,
    P.WORKFLOWS_MANAGE,
    P.NOTIFICATIONS_MANAGE,
    P.FILES_PURGE,
    P.MODULES_MANAGE,
  ],
  DSS_MANAGER: [
    P.USERS_VIEW,
    P.USERS_MANAGE,
    P.REPORT_GRANTS_MANAGE,
    P.WAREHOUSES_VIEW,
    P.SITE_HEAD_CHANGE,
    P.CLIENTS_VIEW,
    P.CLIENTS_MANAGE,
    P.SOPS_VIEW,
    P.SOPS_MANAGE,
    P.IMPORTS_MANAGE,
    P.IMPORTS_SIGN_OFF,
    P.TASKS_REASSIGN,
    P.WORKFLOWS_MANAGE,
    P.SLA_SETTINGS_MANAGE,
    P.FILES_PURGE,
  ],
  DSS_MEMBER: [P.WAREHOUSES_VIEW, P.CLIENTS_VIEW, P.SOPS_VIEW, P.SOPS_MANAGE, P.IMPORTS_MANAGE],
  MBD_MEMBER: [P.WAREHOUSES_VIEW, P.CLIENTS_VIEW, P.SOPS_VIEW],
  OPS_MEMBER: [P.WAREHOUSES_VIEW, P.CLIENTS_VIEW, P.SOPS_VIEW],
  TEAM_MANAGER: [P.WAREHOUSES_VIEW, P.CLIENTS_VIEW, P.SOPS_VIEW],
  REVIEWER: [P.WAREHOUSES_VIEW, P.CLIENTS_VIEW, P.SOPS_VIEW],
};

export function isRoleKey(value: string): value is RoleKey {
  return Object.values(ROLE_KEYS).includes(value as RoleKey);
}

/** Union of the permissions of all the given roles, sorted, without duplicates. */
export function permissionsForRoles(roles: readonly string[]): Permission[] {
  const result = new Set<Permission>();
  for (const role of roles) {
    if (isRoleKey(role)) {
      for (const permission of ROLE_PERMISSIONS[role]) result.add(permission);
    }
  }
  return [...result].sort();
}

/**
 * True when the person sees every warehouse.
 * An MBD team manager is treated like an MBD member (small completion of section 8.3).
 */
export function seesAllWarehouses(roles: readonly string[], teamKey: string): boolean {
  if (roles.some((role) => ALL_WAREHOUSE_ROLES.includes(role as RoleKey))) return true;
  return teamKey === TEAM_KEYS.MBD && roles.includes(ROLE_KEYS.TEAM_MANAGER);
}

/**
 * Which clients a person sees (D5, A-29):
 * - ALL: administrator, DSS Manager and DSS members;
 * - OWN: an MBD member sees only the clients they are the MBD owner of;
 * - MBD_TEAM: an MBD team manager sees every client owned by an MBD team member;
 * - WAREHOUSES: everyone else sees the clients of the warehouses they see.
 */
export type ClientScopeKind = 'ALL' | 'OWN' | 'MBD_TEAM' | 'WAREHOUSES';

const ALL_CLIENT_ROLES: readonly RoleKey[] = [
  ROLE_KEYS.ADMIN,
  ROLE_KEYS.DSS_MANAGER,
  ROLE_KEYS.DSS_MEMBER,
];

export function clientScopeKind(roles: readonly string[], teamKey: string): ClientScopeKind {
  if (roles.some((role) => ALL_CLIENT_ROLES.includes(role as RoleKey))) return 'ALL';
  if (teamKey === TEAM_KEYS.MBD && roles.includes(ROLE_KEYS.TEAM_MANAGER)) return 'MBD_TEAM';
  if (roles.includes(ROLE_KEYS.MBD_MEMBER)) return 'OWN';
  return 'WAREHOUSES';
}

/**
 * Which SOPs a person sees. The client rule above, with two differences:
 * MBD sees the client SOPs of their clients and the General SOPs of the warehouses
 * those clients are served at (B-20), and a person whose only role is REVIEWER sees
 * just the SOPs they are nominated for (Step 7).
 */
export type SopScopeKind = ClientScopeKind | 'NOMINATED';

export function sopScopeKind(roles: readonly string[], teamKey: string): SopScopeKind {
  const known = roles.filter(isRoleKey);
  if (known.length > 0 && known.every((role) => role === ROLE_KEYS.REVIEWER)) return 'NOMINATED';
  return clientScopeKind(roles, teamKey);
}

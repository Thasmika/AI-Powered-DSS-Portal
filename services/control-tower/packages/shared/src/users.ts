import { z } from 'zod';
import {
  type Permission,
  PERMISSIONS,
  PRIVILEGED_ROLES,
  ROLE_KEYS,
  type RoleKey,
  TEAM_KEYS,
  type TeamKey,
} from './access.js';
import { emailSchema } from './auth.js';

/** User administration shapes (Step 2 guide sections 9.1, 9.8, 10, 12.1). */

const roleKeySchema = z.enum(Object.values(ROLE_KEYS) as [RoleKey, ...RoleKey[]]);
const teamKeySchema = z.enum(Object.values(TEAM_KEYS) as [TeamKey, ...TeamKey[]]);

const roleKeysSchema = z
  .array(roleKeySchema)
  .min(1, 'Choose at least one role')
  .refine((keys) => new Set(keys).size === keys.length, 'Each role only once');

const warehouseIdsSchema = z
  .array(z.number().int().positive())
  .max(500)
  .refine((ids) => new Set(ids).size === ids.length, 'Each warehouse only once');

const fullNameSchema = z.string().trim().min(1, 'Enter the full name').max(150);

export const createUserRequestSchema = z.strictObject({
  email: emailSchema,
  fullName: fullNameSchema,
  teamKey: teamKeySchema,
  roleKeys: roleKeysSchema,
  warehouseIds: warehouseIdsSchema.default([]),
});
export type CreateUserRequest = z.infer<typeof createUserRequestSchema>;

export const updateUserRequestSchema = z
  .strictObject({
    email: emailSchema,
    fullName: fullNameSchema,
    teamKey: teamKeySchema,
    roleKeys: roleKeysSchema,
    warehouseIds: warehouseIdsSchema,
    isActive: z.boolean(),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change');
export type UpdateUserRequest = z.infer<typeof updateUserRequestSchema>;

/** Query string of GET /api/users. Values arrive as text, so numbers and booleans are converted. */
export const userListQuerySchema = z.strictObject({
  search: z.string().trim().max(100).optional(),
  teamKey: teamKeySchema.optional(),
  roleKey: roleKeySchema.optional(),
  active: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.enum(['name', 'email', 'lastLogin', 'created']).default('name'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type UserListQuery = z.infer<typeof userListQuerySchema>;

export const reportGrantRequestSchema = z.strictObject({
  /** DEFAULT removes the user's own row, so the role defaults apply again (8.4). */
  effect: z.enum(['GRANT', 'REVOKE', 'DEFAULT']),
  reason: z.string().trim().max(500).optional(),
});
export type ReportGrantRequest = z.infer<typeof reportGrantRequestSchema>;

export type UserStatus = 'ACTIVE' | 'INVITED' | 'LOCKED' | 'DISABLED';

/** Shown as colour plus text in the user list (12.1). The first matching state wins. */
export function userStatus(
  user: { isActive: boolean; passwordHash: string | null; lockedUntil: Date | null },
  now: Date = new Date(),
): UserStatus {
  if (!user.isActive) return 'DISABLED';
  if (user.lockedUntil && user.lockedUntil > now) return 'LOCKED';
  if (!user.passwordHash) return 'INVITED';
  return 'ACTIVE';
}

export interface WarehouseSummary {
  id: number;
  code: string;
  name: string;
}

export interface UserListItem {
  id: number;
  email: string;
  fullName: string;
  team: { key: TeamKey; name: string };
  roles: RoleKey[];
  status: UserStatus;
  lastLoginAt: string | null;
}

export interface UserListResponse {
  items: UserListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface UserDetail extends UserListItem {
  isActive: boolean;
  authProvider: 'LOCAL' | 'MICROSOFT' | 'DSS_PORTAL';
  allWarehouses: boolean;
  /** Rows in user_warehouses; ignored for scope while allWarehouses is true. */
  warehouses: WarehouseSummary[];
  siteHeadOf: WarehouseSummary[];
  openSessions: number;
  lockedUntil: string | null;
  passwordChangedAt: string | null;
  createdAt: string;
}

export interface ReportGrantRow {
  key: string;
  name: string;
  category: string;
  description: string | null;
  /** True when one of the user's roles gives this report. */
  byDefault: boolean;
  override: 'GRANT' | 'REVOKE' | null;
  reason: string | null;
  effective: boolean;
}

/** Responses of the reference lists (GET /api/teams, /roles, /reports, /modules, /warehouses). */
export interface TeamView {
  key: string;
  name: string;
  lead: { id: number; fullName: string } | null;
}

export interface RoleView {
  key: string;
  name: string;
  description: string | null;
}

export interface ModuleView {
  key: string;
  name: string;
  description: string | null;
}

export interface WarehouseView extends WarehouseSummary {
  timeZone: string;
  isActive: boolean;
  siteHead: { id: number; fullName: string } | null;
}

export function holdsPrivilegedRole(roles: readonly string[]): boolean {
  return roles.some((role) => PRIVILEGED_ROLES.includes(role as RoleKey));
}

/**
 * Only an ADMIN may change an account that holds ADMIN or DSS_MANAGER
 * (decision of 15 Nov 2026), and only an ADMIN may give or take those roles (N-06).
 */
export function mayChangeUser(
  callerPermissions: readonly Permission[],
  target: { currentRoles: readonly string[]; newRoles?: readonly string[] },
): boolean {
  if (!callerPermissions.includes(PERMISSIONS.USERS_MANAGE)) return false;
  if (callerPermissions.includes(PERMISSIONS.USERS_ASSIGN_PRIVILEGED_ROLES)) return true;
  return !holdsPrivilegedRole(target.currentRoles) && !holdsPrivilegedRole(target.newRoles ?? []);
}

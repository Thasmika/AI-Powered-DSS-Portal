import { Injectable } from '@nestjs/common';
import type { Prisma } from '@dss/db';
import {
  clientScopeKind,
  computeEffectiveReports,
  type CurrentUser,
  isRoleKey,
  permissionsForRoles,
  seesAllWarehouses,
  sopScopeKind,
  TEAM_KEYS,
  type TeamKey,
} from '@dss/shared';
import { PrismaService } from '../database/prisma.service.js';

type WarehouseSummary = CurrentUser['warehouses'][number];

const warehouseSummary = { id: true, code: true, name: true } as const;

/**
 * Builds the "who is calling" picture for one person (Step 2 guide section 8):
 * roles, permissions, warehouse scope, Site Head warehouses and export rights.
 */
@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  /** Returns null when the user does not exist or is disabled. */
  async loadCurrentUser(userId: number): Promise<CurrentUser | null> {
    const db = this.prisma.client;
    const user = await db.user.findUnique({
      where: { id: userId },
      include: {
        team: true,
        roles: { include: { role: true } },
        warehouses: { include: { warehouse: { select: warehouseSummary } } },
        siteHeadOf: { select: warehouseSummary, orderBy: { code: 'asc' } },
        reportGrants: { include: { report: { select: { key: true } } } },
      },
    });
    if (!user || !user.isActive) return null;

    const roles = user.roles
      .map((r) => r.role.key)
      .filter(isRoleKey)
      .sort();
    const roleIds = user.roles.map((r) => r.roleId);
    const teamKey = user.team.key as TeamKey;
    const allWarehouses = seesAllWarehouses(roles, teamKey);

    const [roleGrants, activeReports, modules, everyWarehouse] = await Promise.all([
      db.roleReportGrant.findMany({
        where: { roleId: { in: roleIds } },
        select: { report: { select: { key: true } } },
      }),
      db.report.findMany({
        where: { isActive: true, module: { isEnabled: true } },
        select: { key: true },
      }),
      db.module.findMany({
        where: { isEnabled: true },
        select: { key: true, name: true },
        orderBy: { sortOrder: 'asc' },
      }),
      allWarehouses
        ? db.warehouse.findMany({ select: warehouseSummary, orderBy: { code: 'asc' } })
        : Promise.resolve([]),
    ]);

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      team: { key: teamKey, name: user.team.name },
      roles,
      permissions: permissionsForRoles(roles),
      allWarehouses,
      warehouses: allWarehouses
        ? everyWarehouse
        : mergeWarehouses(
            user.warehouses.map((w) => w.warehouse),
            user.siteHeadOf,
          ),
      siteHeadOf: user.siteHeadOf,
      reports: computeEffectiveReports({
        activeReportKeys: activeReports.map((r) => r.key),
        roleDefaultKeys: roleGrants.map((g) => g.report.key),
        userOverrides: user.reportGrants.map((g) => ({
          reportKey: g.report.key,
          effect: g.effect,
        })),
      }),
      modules,
    };
  }
}

/** A Site Head always sees the warehouses they head, as well as their assigned ones (8.3). */
function mergeWarehouses(...lists: WarehouseSummary[][]): WarehouseSummary[] {
  const byId = new Map<number, WarehouseSummary>();
  for (const list of lists) for (const w of list) byId.set(w.id, w);
  return [...byId.values()].sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Prisma filter that limits a warehouse query to what the caller may see.
 * Later steps use the same idea for SOPs and tasks; out-of-scope records answer 404.
 */
export function warehouseScope(user: CurrentUser): Prisma.WarehouseWhereInput {
  if (user.allWarehouses) return {};
  return { id: { in: user.warehouses.map((w) => w.id) } };
}

/**
 * Prisma filter for the SOPs a caller may see (see sopScopeKind). Out-of-scope SOPs answer 404.
 * Anyone nominated as a reviewer also sees that SOP, whatever their team (B-15, A-40).
 */
export function sopScope(user: CurrentUser): Prisma.SopWhereInput {
  const nominated: Prisma.SopWhereInput = {
    nominations: { some: { reviewerUserId: user.id, removedAt: null } },
  };
  const orNominated = (own: Prisma.SopWhereInput): Prisma.SopWhereInput => ({
    OR: [own, nominated],
  });
  /** Client SOPs of these clients, and the General SOPs of the warehouses they are served at (B-20). */
  const clientsAndTheirWarehouses = (client: Prisma.ClientWhereInput): Prisma.SopWhereInput => ({
    OR: [
      { level: 'CLIENT', client },
      {
        level: 'WAREHOUSE',
        warehouse: { clients: { some: { isActive: true, client } } },
      },
      nominated,
    ],
  });
  switch (sopScopeKind(user.roles, user.team.key)) {
    case 'ALL':
      return {};
    case 'OWN':
      return clientsAndTheirWarehouses({ mbdOwnerUserId: user.id });
    case 'MBD_TEAM':
      return clientsAndTheirWarehouses({ mbdOwner: { team: { key: TEAM_KEYS.MBD } } });
    case 'WAREHOUSES':
      return user.allWarehouses
        ? {}
        : orNominated({ warehouseId: { in: user.warehouses.map((w) => w.id) } });
    case 'NOMINATED':
      return nominated;
  }
}

/** Prisma filter for the clients a caller may see (D5, A-29; see clientScopeKind). */
export function clientScope(user: CurrentUser): Prisma.ClientWhereInput {
  switch (clientScopeKind(user.roles, user.team.key)) {
    case 'ALL':
      return {};
    case 'OWN':
      return { mbdOwnerUserId: user.id };
    case 'MBD_TEAM':
      return { mbdOwner: { team: { key: TEAM_KEYS.MBD } } };
    case 'WAREHOUSES':
      return {
        warehouses: {
          some: { isActive: true, warehouseId: { in: user.warehouses.map((w) => w.id) } },
        },
      };
  }
}

import { Injectable } from '@nestjs/common';
import type { Prisma } from '@dss/db';
import {
  type DashboardContext,
  dashboardContext,
  loadCoverageLinks,
  loadDashSops,
  loadDashVersions,
  loadDoneStages,
  stageNames,
} from '@dss/server';
import {
  type CoverageLink,
  type DashDoneStage,
  type DashSop,
  type DashVersion,
  type DateRange,
  sopScopeKind,
} from '@dss/shared';
import { clientScope, sopScope, warehouseScope } from '../access/access.service.js';
import type { Caller } from '../common/caller.js';
import { PrismaService } from '../database/prisma.service.js';

export interface WarehouseRef {
  id: number;
  code: string;
  name: string;
}

/**
 * The dashboard records for one caller (Step 9). Every query is limited by the caller's SOP,
 * client and warehouse scope, so pages, reports and exports only count what that person
 * may see (D5, A-16).
 */
@Injectable()
export class DashboardDataService {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma.client;
  }

  context(now = new Date()): Promise<DashboardContext> {
    return dashboardContext(this.db, now);
  }

  stageNames(): Promise<Map<number, string>> {
    return stageNames(this.db);
  }

  sopWhere(caller: Caller, extra: Prisma.SopWhereInput = {}): Prisma.SopWhereInput {
    return { AND: [sopScope(caller), extra] };
  }

  sops(caller: Caller, ctx: DashboardContext, extra?: Prisma.SopWhereInput): Promise<DashSop[]> {
    return loadDashSops(this.db, this.sopWhere(caller, extra), ctx);
  }

  async done(
    caller: Caller,
    range: DateRange,
    extra?: Prisma.SopWhereInput,
  ): Promise<DashDoneStage[]> {
    return loadDoneStages(this.db, this.sopWhere(caller, extra), range, await this.stageNames());
  }

  versions(caller: Caller, range: DateRange, extra?: Prisma.SopWhereInput): Promise<DashVersion[]> {
    return loadDashVersions(this.db, this.sopWhere(caller, extra), range);
  }

  /** Active client-warehouse links the caller sees: the client scope and the warehouse scope. */
  coverageLinks(caller: Caller, warehouseId?: number): Promise<CoverageLink[]> {
    return loadCoverageLinks(this.db, {
      client: clientScope(caller),
      warehouse: warehouseScope(caller),
      ...(warehouseId ? { warehouseId } : {}),
    });
  }

  /** Active warehouses in the caller's scope, by code. */
  warehouses(caller: Caller, only?: number): Promise<WarehouseRef[]> {
    return this.db.warehouse.findMany({
      where: { AND: [warehouseScope(caller), { isActive: true }, only ? { id: only } : {}] },
      select: { id: true, code: true, name: true },
      orderBy: { code: 'asc' },
    });
  }

  /** True when the caller sees every SOP, so department-wide outputs are theirs to see. */
  seesEverything(caller: Caller): boolean {
    return sopScopeKind(caller.roles, caller.team.key) === 'ALL';
  }

  /** The scope named on exports and the weekly PDF. */
  scopeLabel(caller: Caller): string {
    switch (sopScopeKind(caller.roles, caller.team.key)) {
      case 'ALL':
        return 'All warehouses and clients';
      case 'OWN':
        return `Clients owned by ${caller.fullName}`;
      case 'MBD_TEAM':
        return 'Clients owned by the MBD team';
      case 'NOMINATED':
        return `SOPs ${caller.fullName} is nominated to review`;
      case 'WAREHOUSES':
        return caller.allWarehouses
          ? 'All warehouses'
          : `Warehouses ${caller.warehouses.map((w) => w.code).join(', ') || 'none'}`;
    }
  }
}

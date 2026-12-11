import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@dss/db';
import {
  MODULE_AUDIT_ACTIONS,
  type ModuleAdminView,
  type ModuleView,
  PERMISSIONS,
  peopleQuerySchema,
  type PersonOption,
  type RoleView,
  type TeamView,
  type UpdateModuleRequest,
  updateModuleRequestSchema,
  type UpdateTeamRequest,
  updateTeamRequestSchema,
} from '@dss/shared';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service.js';
import { clientInfo } from '../common/client-info.js';
import { type Caller, CurrentCaller, RequirePermissions } from '../common/decorators.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PrismaService } from '../database/prisma.service.js';

const teamSelect = {
  key: true,
  name: true,
  lead: { select: { id: true, fullName: true } },
} as const;

/** Lists for forms and the left navigation. Any signed-in person may read them. */
@ApiTags('Reference')
@Controller()
export class ReferenceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('teams')
  @ApiOperation({ summary: 'Teams with their lead' })
  async teams(): Promise<TeamView[]> {
    return this.prisma.client.team.findMany({
      where: { isActive: true },
      select: teamSelect,
      orderBy: { id: 'asc' },
    });
  }

  @Patch('teams/:key')
  @RequirePermissions(PERMISSIONS.REFERENCE_MANAGE)
  @ApiOperation({
    summary: 'Set the team lead, who receives overdue notices (A-18) [reference.manage]',
  })
  @ApiBody({ schema: bodySchema(updateTeamRequestSchema) })
  async updateTeam(
    @CurrentCaller() caller: Caller,
    @Param('key') key: string,
    @Body(new ZodValidationPipe(updateTeamRequestSchema)) body: UpdateTeamRequest,
    @Req() request: Request,
  ): Promise<TeamView> {
    const db = this.prisma.client;
    const team = await db.team.findUnique({ where: { key }, select: teamSelect });
    if (!team) throw new NotFoundException('Team not found');
    if (body.leadUserId !== null) {
      const lead = await db.user.findUnique({
        where: { id: body.leadUserId },
        select: { isActive: true },
      });
      if (!lead?.isActive) {
        const message = 'Choose an active user';
        throw new BadRequestException({ message, issues: [{ field: 'leadUserId', message }] });
      }
    }
    return db.$transaction(async (tx) => {
      const updated = await tx.team.update({
        where: { key },
        data: { leadUserId: body.leadUserId },
        select: teamSelect,
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'TEAM_LEAD_CHANGED',
          entityType: 'Team',
          entityId: key,
          before: { lead: team.lead },
          after: { lead: updated.lead },
          ipAddress: clientInfo(request).ipAddress,
        },
        tx,
      );
      return updated;
    });
  }

  /**
   * Active people for choosing an owner, Site Head, team lead or reviewer.
   * Name, e-mail and team only: the internal staff list, open to every signed-in person.
   */
  @Get('people')
  @ApiOperation({ summary: 'Active people, optionally with one role or team' })
  async people(
    @Query(new ZodValidationPipe(peopleQuerySchema)) query: { roleKey?: string; teamKey?: string },
  ): Promise<PersonOption[]> {
    const where: Prisma.UserWhereInput = {
      isActive: true,
      ...(query.roleKey ? { roles: { some: { role: { key: query.roleKey } } } } : {}),
      ...(query.teamKey ? { team: { key: query.teamKey } } : {}),
    };
    const users = await this.prisma.client.user.findMany({
      where,
      select: { id: true, fullName: true, email: true, team: { select: { name: true } } },
      orderBy: { fullName: 'asc' },
      take: 1000,
    });
    return users.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      team: u.team.name,
    }));
  }

  @Get('roles')
  @ApiOperation({ summary: 'The seven roles' })
  async roles(): Promise<RoleView[]> {
    return this.prisma.client.role.findMany({
      select: { key: true, name: true, description: true },
      orderBy: { id: 'asc' },
    });
  }

  @Get('modules')
  @ApiOperation({ summary: 'Enabled modules, for the left navigation (PLT-02)' })
  async modules(): Promise<ModuleView[]> {
    return this.prisma.client.module.findMany({
      where: { isEnabled: true },
      select: { key: true, name: true, description: true },
      orderBy: { sortOrder: 'asc' },
    });
  }

  @Get('modules/admin')
  @RequirePermissions(PERMISSIONS.MODULES_MANAGE)
  @ApiOperation({
    summary: 'Every module, switched on or off, for Administration [modules.manage]',
  })
  async adminModules(): Promise<ModuleAdminView[]> {
    const db = this.prisma.client;
    const [modules, open] = await Promise.all([
      db.module.findMany({
        select: moduleAdminSelect,
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      db.workItem.groupBy({ by: ['moduleId'], where: { status: 'IN_PROGRESS' }, _count: true }),
    ]);
    const openByModule = new Map(open.map((row) => [row.moduleId, row._count]));
    return modules.map((m) => toModuleAdminView(m, openByModule.get(m.id) ?? 0));
  }

  @Patch('modules/:key')
  @RequirePermissions(PERMISSIONS.MODULES_MANAGE)
  @ApiOperation({
    summary: 'Rename, describe, order or switch a module on or off (PLT-02) [modules.manage]',
  })
  @ApiBody({ schema: bodySchema(updateModuleRequestSchema) })
  async updateModule(
    @CurrentCaller() caller: Caller,
    @Param('key') key: string,
    @Body(new ZodValidationPipe(updateModuleRequestSchema)) body: UpdateModuleRequest,
    @Req() request: Request,
  ): Promise<ModuleAdminView> {
    const db = this.prisma.client;
    const before = await db.module.findUnique({ where: { key }, select: moduleAdminSelect });
    if (!before) throw new NotFoundException('Module not found');
    return db.$transaction(async (tx) => {
      const updated = await tx.module.update({
        where: { key },
        data: body,
        select: moduleAdminSelect,
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: MODULE_AUDIT_ACTIONS.UPDATED,
          entityType: 'Module',
          entityId: key,
          before: pick(before, Object.keys(body)),
          after: pick(updated, Object.keys(body)),
          ipAddress: clientInfo(request).ipAddress,
        },
        tx,
      );
      const open = await tx.workItem.count({
        where: { moduleId: updated.id, status: 'IN_PROGRESS' },
      });
      return toModuleAdminView(updated, open);
    });
  }
}

const moduleAdminSelect = {
  id: true,
  key: true,
  name: true,
  description: true,
  isEnabled: true,
  sortOrder: true,
  updatedAt: true,
} as const;

type ModuleRow = Prisma.ModuleGetPayload<{ select: typeof moduleAdminSelect }>;

function toModuleAdminView(m: ModuleRow, openItems: number): ModuleAdminView {
  return {
    key: m.key,
    name: m.name,
    description: m.description,
    isEnabled: m.isEnabled,
    sortOrder: m.sortOrder,
    updatedAt: m.updatedAt.toISOString(),
    openItems,
  };
}

function pick(row: ModuleRow, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((k) => [k, row[k as keyof ModuleRow]]));
}

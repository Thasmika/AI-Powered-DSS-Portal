import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CreateWarehouseRequest,
  SiteHeadChangeRequest,
  UpdateWarehouseRequest,
  WarehouseView,
} from '@dss/shared';
import { AuditService } from '../audit/audit.service.js';
import type { Caller } from '../common/caller.js';
import type { ClientInfo } from '../common/client-info.js';
import { PrismaService } from '../database/prisma.service.js';

export const warehouseSelect = {
  id: true,
  code: true,
  name: true,
  timeZone: true,
  isActive: true,
  siteHead: { select: { id: true, fullName: true } },
} as const;

/** Adding and editing warehouses, and the Site Head change (Step 3). Every change is audited. */
@Injectable()
export class WarehousesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(
    caller: Caller,
    body: CreateWarehouseRequest,
    client: ClientInfo,
  ): Promise<WarehouseView> {
    const db = this.prisma.client;
    if (await db.warehouse.findUnique({ where: { code: body.code }, select: { id: true } })) {
      throw new ConflictException('A warehouse with this code already exists');
    }
    return db.$transaction(async (tx) => {
      const warehouse = await tx.warehouse.create({ data: body, select: warehouseSelect });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'WAREHOUSE_CREATED',
          entityType: 'Warehouse',
          entityId: warehouse.id,
          after: body,
          ipAddress: client.ipAddress,
        },
        tx,
      );
      return warehouse;
    });
  }

  async update(
    caller: Caller,
    id: number,
    body: UpdateWarehouseRequest,
    client: ClientInfo,
  ): Promise<WarehouseView> {
    const db = this.prisma.client;
    const before = await db.warehouse.findUnique({ where: { id }, select: warehouseSelect });
    if (!before) throw new NotFoundException('Warehouse not found');
    return db.$transaction(async (tx) => {
      const after = await tx.warehouse.update({
        where: { id },
        data: body,
        select: warehouseSelect,
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'WAREHOUSE_UPDATED',
          entityType: 'Warehouse',
          entityId: id,
          before: { name: before.name, isActive: before.isActive },
          after: { name: after.name, isActive: after.isActive },
          ipAddress: client.ipAddress,
        },
        tx,
      );
      return after;
    });
  }

  /** Section 3.1: the DSS Manager may hand stage 5 to another person while the Site Head is away. */
  async changeSiteHead(
    caller: Caller,
    id: number,
    body: SiteHeadChangeRequest,
    client: ClientInfo,
  ): Promise<WarehouseView> {
    const db = this.prisma.client;
    const before = await db.warehouse.findUnique({ where: { id }, select: warehouseSelect });
    if (!before) throw new NotFoundException('Warehouse not found');
    if (body.siteHeadUserId !== null) {
      const person = await db.user.findUnique({
        where: { id: body.siteHeadUserId },
        select: { isActive: true },
      });
      if (!person?.isActive) {
        throw new BadRequestException({
          message: 'Choose an active user',
          issues: [{ field: 'siteHeadUserId', message: 'Choose an active user' }],
        });
      }
    }
    return db.$transaction(async (tx) => {
      const after = await tx.warehouse.update({
        where: { id },
        data: { siteHeadUserId: body.siteHeadUserId },
        select: warehouseSelect,
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'WAREHOUSE_SITE_HEAD_CHANGED',
          entityType: 'Warehouse',
          entityId: id,
          before: { siteHead: before.siteHead },
          after: { siteHead: after.siteHead, reason: body.reason },
          ipAddress: client.ipAddress,
        },
        tx,
      );
      return after;
    });
  }
}

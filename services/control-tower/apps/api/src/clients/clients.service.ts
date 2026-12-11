import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@dss/db';
import {
  type ClientListQuery,
  type ClientListResponse,
  type ClientView,
  type CreateClientRequest,
  ROLE_KEYS,
  type UpdateClientRequest,
} from '@dss/shared';
import { clientScope } from '../access/access.service.js';
import { AuditService, type Db } from '../audit/audit.service.js';
import type { Caller } from '../common/caller.js';
import type { ClientInfo } from '../common/client-info.js';
import { PrismaService } from '../database/prisma.service.js';

const clientInclude = {
  mbdOwner: { select: { id: true, fullName: true } },
  warehouses: {
    where: { isActive: true },
    include: { warehouse: { select: { id: true, code: true, name: true } } },
  },
  sops: {
    select: {
      owner: { select: { fullName: true } },
      files: {
        where: { kind: 'SOP_DOCUMENT' },
        orderBy: [{ uploadedAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: { uploadedAt: true, uploadedBy: { select: { fullName: true } } },
      },
    },
  },
} satisfies Prisma.ClientInclude;

type ClientRow = Prisma.ClientGetPayload<{ include: typeof clientInclude }>;

function toView(client: ClientRow): ClientView {
  return {
    id: client.id,
    code: client.code,
    name: client.name,
    isActive: client.isActive,
    mbdOwner: client.mbdOwner,
    warehouses: client.warehouses
      .map((link) => link.warehouse)
      .sort((a, b) => a.code.localeCompare(b.code)),
    dssAssignment: dssAssignmentOf(client.sops),
  };
}

/** Who in DSS looks after the client: its SOP owners, and who last uploaded an SOP document. */
function dssAssignmentOf(sops: ClientRow['sops']): ClientView['dssAssignment'] {
  const owners = [...new Set(sops.map((s) => s.owner.fullName))].sort((a, b) => a.localeCompare(b));
  const latest = sops
    .flatMap((s) => s.files)
    .sort((a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime())[0];
  return {
    owners,
    lastEditedBy: latest?.uploadedBy.fullName ?? null,
    lastEditedAt: latest?.uploadedAt.toISOString() ?? null,
  };
}

/** Clients, their warehouses and MBD owner (Step 3, D5). Every change is audited. */
@Injectable()
export class ClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(caller: Caller, query: ClientListQuery): Promise<ClientListResponse> {
    const where: Prisma.ClientWhereInput = {
      AND: [
        clientScope(caller),
        query.search
          ? { OR: [{ code: { contains: query.search } }, { name: { contains: query.search } }] }
          : {},
        query.warehouseId
          ? { warehouses: { some: { warehouseId: query.warehouseId, isActive: true } } }
          : {},
        query.active === undefined ? {} : { isActive: query.active },
      ],
    };
    const db = this.prisma.client;
    const [total, clients] = await Promise.all([
      db.client.count({ where }),
      db.client.findMany({
        where,
        include: clientInclude,
        orderBy: [{ [query.sort]: query.order }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { items: clients.map(toView), total, page: query.page, pageSize: query.pageSize };
  }

  /** Outside the caller's scope answers 404. */
  async get(caller: Caller, id: number): Promise<ClientView> {
    const client = await this.prisma.client.client.findFirst({
      where: { AND: [{ id }, clientScope(caller)] },
      include: clientInclude,
    });
    if (!client) throw new NotFoundException('Client not found');
    return toView(client);
  }

  async create(caller: Caller, body: CreateClientRequest, info: ClientInfo): Promise<ClientView> {
    const db = this.prisma.client;
    if (await db.client.findUnique({ where: { code: body.code }, select: { id: true } })) {
      throw new ConflictException('A client with this code already exists');
    }
    await this.assertMbdOwner(body.mbdOwnerUserId);
    await this.assertWarehouses(body.warehouseIds);

    const id = await db.$transaction(async (tx) => {
      const client = await tx.client.create({
        data: {
          code: body.code,
          name: body.name,
          mbdOwnerUserId: body.mbdOwnerUserId,
          warehouses: { create: body.warehouseIds.map((warehouseId) => ({ warehouseId })) },
        },
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'CLIENT_CREATED',
          entityType: 'Client',
          entityId: client.id,
          after: body,
          ipAddress: info.ipAddress,
        },
        tx,
      );
      return client.id;
    });
    return this.get(caller, id);
  }

  async update(
    caller: Caller,
    id: number,
    body: UpdateClientRequest,
    info: ClientInfo,
  ): Promise<ClientView> {
    const db = this.prisma.client;
    const before = await db.client.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Client not found');
    if (body.mbdOwnerUserId !== undefined) await this.assertMbdOwner(body.mbdOwnerUserId);

    await db.$transaction(async (tx) => {
      await tx.client.update({ where: { id }, data: body });
      const action =
        body.mbdOwnerUserId !== undefined && body.mbdOwnerUserId !== before.mbdOwnerUserId
          ? 'CLIENT_MBD_OWNER_CHANGED'
          : 'CLIENT_UPDATED';
      await this.audit.record(
        {
          actorUserId: caller.id,
          action,
          entityType: 'Client',
          entityId: id,
          before: {
            name: before.name,
            mbdOwnerUserId: before.mbdOwnerUserId,
            isActive: before.isActive,
          },
          after: body,
          ipAddress: info.ipAddress,
        },
        tx,
      );
    });
    return this.get(caller, id);
  }

  /** Sets the active links to exactly this list; removed links are switched off, not deleted. */
  async setWarehouses(
    caller: Caller,
    id: number,
    warehouseIds: number[],
    info: ClientInfo,
  ): Promise<ClientView> {
    const db = this.prisma.client;
    const client = await db.client.findUnique({ where: { id }, include: { warehouses: true } });
    if (!client) throw new NotFoundException('Client not found');
    await this.assertWarehouses(warehouseIds);

    const before = client.warehouses
      .filter((l) => l.isActive)
      .map((l) => l.warehouseId)
      .sort((a, b) => a - b);
    await db.$transaction(async (tx) => {
      await this.applyLinks(tx, id, warehouseIds);
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'CLIENT_WAREHOUSES_CHANGED',
          entityType: 'Client',
          entityId: id,
          before: { warehouseIds: before },
          after: { warehouseIds: [...warehouseIds].sort((a, b) => a - b) },
          ipAddress: info.ipAddress,
        },
        tx,
      );
    });
    return this.get(caller, id);
  }

  private async applyLinks(tx: Db, clientId: number, warehouseIds: number[]): Promise<void> {
    await tx.clientWarehouse.updateMany({
      where: { clientId, warehouseId: { notIn: warehouseIds } },
      data: { isActive: false },
    });
    for (const warehouseId of warehouseIds) {
      await tx.clientWarehouse.upsert({
        where: { clientId_warehouseId: { clientId, warehouseId } },
        update: { isActive: true },
        create: { clientId, warehouseId },
      });
    }
  }

  /** The MBD owner must be an active user holding the MBD member role. */
  private async assertMbdOwner(userId: number | null): Promise<void> {
    if (userId === null) return;
    const user = await this.prisma.client.user.findFirst({
      where: {
        id: userId,
        isActive: true,
        roles: { some: { role: { key: ROLE_KEYS.MBD_MEMBER } } },
      },
      select: { id: true },
    });
    if (!user) {
      const message = 'Choose an active user with the MBD member role';
      throw new BadRequestException({ message, issues: [{ field: 'mbdOwnerUserId', message }] });
    }
  }

  private async assertWarehouses(ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    const found = await this.prisma.client.warehouse.count({ where: { id: { in: ids } } });
    if (found !== ids.length) {
      const message = 'One or more warehouses do not exist';
      throw new BadRequestException({ message, issues: [{ field: 'warehouseIds', message }] });
    }
  }
}

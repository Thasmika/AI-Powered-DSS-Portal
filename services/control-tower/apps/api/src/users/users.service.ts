import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@dss/db';
import {
  type CreateUserRequest,
  isRoleKey,
  mayChangeUser,
  ROLE_KEYS,
  seesAllWarehouses,
  type TeamKey,
  type UpdateUserRequest,
  type UserDetail,
  type UserListItem,
  type UserListQuery,
  type UserListResponse,
  userStatus,
} from '@dss/shared';
import { AuditService, type Db } from '../audit/audit.service.js';
import type { Caller } from '../common/caller.js';
import type { ClientInfo } from '../common/client-info.js';
import { queuePasswordLink } from '../common/jobs.js';
import { PrismaService } from '../database/prisma.service.js';
import { SessionService } from '../auth/session.service.js';

const listInclude = {
  team: true,
  roles: { include: { role: true } },
} satisfies Prisma.UserInclude;

const detailInclude = {
  ...listInclude,
  warehouses: { include: { warehouse: { select: { id: true, code: true, name: true } } } },
  siteHeadOf: { select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } },
} satisfies Prisma.UserInclude;

type UserWithList = Prisma.UserGetPayload<{ include: typeof listInclude }>;

const NOT_ALLOWED_PRIVILEGED =
  'Only an administrator can change accounts with the ADMIN or DSS Manager role';

/** User administration (Step 2 guide 9.1, 9.8, 10). Every change and its audit row share a transaction. */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
  ) {}

  async list(query: UserListQuery): Promise<UserListResponse> {
    const where: Prisma.UserWhereInput = {
      ...(query.search
        ? { OR: [{ fullName: { contains: query.search } }, { email: { contains: query.search } }] }
        : {}),
      ...(query.teamKey ? { team: { key: query.teamKey } } : {}),
      ...(query.roleKey ? { roles: { some: { role: { key: query.roleKey } } } } : {}),
      ...(query.active === undefined ? {} : { isActive: query.active }),
    };
    const orderBy: Prisma.UserOrderByWithRelationInput[] = {
      name: [{ fullName: query.order }],
      email: [{ email: query.order }],
      lastLogin: [{ lastLoginAt: { sort: query.order, nulls: 'last' as const } }],
      created: [{ createdAt: query.order }],
    }[query.sort];

    const db = this.prisma.client;
    const [total, users] = await Promise.all([
      db.user.count({ where }),
      db.user.findMany({
        where,
        include: listInclude,
        orderBy: [...orderBy, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: users.map(toListItem),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(id: number): Promise<UserDetail> {
    const user = await this.prisma.client.user.findUnique({
      where: { id },
      include: {
        ...detailInclude,
        _count: {
          select: { sessions: { where: { endedAt: null, expiresAt: { gt: new Date() } } } },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found');

    const item = toListItem(user);
    return {
      ...item,
      isActive: user.isActive,
      authProvider: user.authProvider,
      allWarehouses: seesAllWarehouses(item.roles, item.team.key),
      warehouses: user.warehouses
        .map((w) => w.warehouse)
        .sort((a, b) => a.code.localeCompare(b.code)),
      siteHeadOf: user.siteHeadOf,
      openSessions: user._count.sessions,
      lockedUntil: user.lockedUntil?.toISOString() ?? null,
      passwordChangedAt: user.passwordChangedAt?.toISOString() ?? null,
      createdAt: user.createdAt.toISOString(),
    };
  }

  async create(caller: Caller, body: CreateUserRequest, client: ClientInfo): Promise<UserDetail> {
    if (!mayChangeUser(caller.permissions, { currentRoles: [], newRoles: body.roleKeys })) {
      throw new ForbiddenException(NOT_ALLOWED_PRIVILEGED);
    }
    const db = this.prisma.client;
    if (await db.user.findUnique({ where: { email: body.email }, select: { id: true } })) {
      throw new ConflictException('A user with this e-mail already exists');
    }
    const team = await this.findTeam(body.teamKey);
    const roles = await this.findRoles(body.roleKeys);
    const warehouses = await this.findWarehouses(body.warehouseIds);

    const userId = await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: body.email,
          fullName: body.fullName,
          teamId: team.id,
          createdById: caller.id,
          roles: { create: roles.map((role) => ({ roleId: role.id, assignedById: caller.id })) },
          warehouses: { create: warehouses.map((w) => ({ warehouseId: w.id })) },
        },
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'USER_CREATED',
          entityType: 'User',
          entityId: user.id,
          after: {
            email: user.email,
            fullName: user.fullName,
            team: team.key,
            roles: body.roleKeys,
            warehouses: warehouses.map((w) => w.code),
          },
          ipAddress: client.ipAddress,
        },
        tx,
      );
      await queuePasswordLink(tx, { userId: user.id, purpose: 'INVITE', requestedById: caller.id });
      return user.id;
    });
    return this.get(userId);
  }

  async update(
    caller: Caller,
    id: number,
    body: UpdateUserRequest,
    client: ClientInfo,
  ): Promise<UserDetail> {
    const db = this.prisma.client;
    const target = await db.user.findUnique({ where: { id }, include: detailInclude });
    if (!target) throw new NotFoundException('User not found');

    const currentRoles = target.roles.map((r) => r.role.key);
    if (!mayChangeUser(caller.permissions, { currentRoles, newRoles: body.roleKeys })) {
      throw new ForbiddenException(NOT_ALLOWED_PRIVILEGED);
    }

    const removesAdmin =
      body.roleKeys !== undefined &&
      currentRoles.includes(ROLE_KEYS.ADMIN) &&
      !body.roleKeys.includes(ROLE_KEYS.ADMIN);
    const disables = body.isActive === false && target.isActive;

    if (caller.id === id && disables) {
      throw new BadRequestException('You cannot disable your own account');
    }
    if (caller.id === id && removesAdmin) {
      throw new BadRequestException('You cannot remove your own ADMIN role');
    }
    if (target.isActive && currentRoles.includes(ROLE_KEYS.ADMIN) && (disables || removesAdmin)) {
      await this.assertAnotherActiveAdmin(id);
    }

    if (body.email && body.email !== target.email) {
      const taken = await db.user.findUnique({
        where: { email: body.email },
        select: { id: true },
      });
      if (taken) throw new ConflictException('A user with this e-mail already exists');
    }
    const team = body.teamKey ? await this.findTeam(body.teamKey) : target.team;
    const roles = body.roleKeys ? await this.findRoles(body.roleKeys) : null;
    const warehouses = body.warehouseIds ? await this.findWarehouses(body.warehouseIds) : null;

    await db.$transaction(async (tx) => {
      const audit = (action: string, before: unknown, after: unknown) =>
        this.audit.record(
          {
            actorUserId: caller.id,
            action,
            entityType: 'User',
            entityId: id,
            before,
            after,
            ipAddress: client.ipAddress,
          },
          tx,
        );

      const before = { email: target.email, fullName: target.fullName, team: target.team.key };
      const after = {
        email: body.email ?? target.email,
        fullName: body.fullName ?? target.fullName,
        team: team.key,
      };
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        await tx.user.update({
          where: { id },
          data: { email: after.email, fullName: after.fullName, teamId: team.id },
        });
        await audit('USER_UPDATED', before, after);
        // Links already sent went to the old address, so they stop working.
        if (after.email !== before.email) await revokeUnusedLinks(tx, id);
      }

      if (roles && !sameSet(currentRoles, body.roleKeys!)) {
        await tx.userRole.deleteMany({ where: { userId: id } });
        await tx.userRole.createMany({
          data: roles.map((role) => ({ userId: id, roleId: role.id, assignedById: caller.id })),
        });
        await audit(
          'USER_ROLES_CHANGED',
          { roles: [...currentRoles].sort() },
          { roles: [...body.roleKeys!].sort() },
        );
      }

      if (warehouses) {
        const oldCodes = target.warehouses.map((w) => w.warehouse.code).sort();
        const newCodes = warehouses.map((w) => w.code).sort();
        if (!sameSet(oldCodes, newCodes)) {
          await tx.userWarehouse.deleteMany({ where: { userId: id } });
          await tx.userWarehouse.createMany({
            data: warehouses.map((w) => ({ userId: id, warehouseId: w.id })),
          });
          await audit(
            'USER_WAREHOUSES_CHANGED',
            { warehouses: oldCodes },
            { warehouses: newCodes },
          );
        }
      }

      if (body.isActive !== undefined && body.isActive !== target.isActive) {
        await tx.user.update({ where: { id }, data: { isActive: body.isActive } });
        if (!body.isActive) {
          await this.sessions.endAllForUser(id, 'DISABLED', { db: tx });
          await revokeUnusedLinks(tx, id);
        }
        await audit(
          body.isActive ? 'USER_ENABLED' : 'USER_DISABLED',
          { isActive: target.isActive },
          { isActive: body.isActive },
        );
      }
    });
    return this.get(id);
  }

  /** A new invite link, only while the person has not chosen a password yet. */
  async resendInvite(caller: Caller, id: number): Promise<void> {
    const target = await this.findChangeableTarget(caller, id);
    if (!target.isActive) throw new ConflictException('This account is disabled');
    if (target.passwordHash) {
      throw new ConflictException('This person has already set a password. Send a reset instead');
    }
    await queuePasswordLink(this.prisma.client, {
      userId: id,
      purpose: 'INVITE',
      requestedById: caller.id,
    });
  }

  async sendReset(caller: Caller, id: number): Promise<void> {
    const target = await this.findChangeableTarget(caller, id);
    if (!target.isActive) throw new ConflictException('This account is disabled');
    if (target.authProvider !== 'LOCAL') {
      throw new ConflictException('This account signs in with Microsoft');
    }
    if (!target.passwordHash) {
      throw new ConflictException(
        'This person has not set a password yet. Resend the invite instead',
      );
    }
    await queuePasswordLink(this.prisma.client, {
      userId: id,
      purpose: 'RESET',
      requestedById: caller.id,
    });
  }

  async endSessions(caller: Caller, id: number, client: ClientInfo): Promise<{ ended: number }> {
    await this.findChangeableTarget(caller, id);
    const ended = await this.prisma.client.$transaction(async (tx) => {
      const count = await this.sessions.endAllForUser(id, 'ADMIN', { db: tx });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'USER_SESSIONS_ENDED',
          entityType: 'User',
          entityId: id,
          after: { ended: count },
          ipAddress: client.ipAddress,
        },
        tx,
      );
      return count;
    });
    return { ended };
  }

  /** Loads a user and applies the "only ADMIN changes privileged accounts" rule. */
  async findChangeableTarget(caller: Caller, id: number) {
    const target = await this.prisma.client.user.findUnique({
      where: { id },
      include: { roles: { include: { role: true } } },
    });
    if (!target) throw new NotFoundException('User not found');
    if (!mayChangeUser(caller.permissions, { currentRoles: target.roles.map((r) => r.role.key) })) {
      throw new ForbiddenException(NOT_ALLOWED_PRIVILEGED);
    }
    return target;
  }

  private async assertAnotherActiveAdmin(exceptUserId: number): Promise<void> {
    const others = await this.prisma.client.user.count({
      where: {
        id: { not: exceptUserId },
        isActive: true,
        roles: { some: { role: { key: ROLE_KEYS.ADMIN } } },
      },
    });
    if (others === 0) {
      throw new ConflictException('At least one active administrator must remain');
    }
  }

  private async findTeam(key: TeamKey) {
    const team = await this.prisma.client.team.findUnique({ where: { key } });
    if (!team || !team.isActive) throw new BadRequestException(`Unknown team ${key}`);
    return team;
  }

  private async findRoles(keys: readonly string[]) {
    const roles = await this.prisma.client.role.findMany({ where: { key: { in: [...keys] } } });
    if (roles.length !== keys.length) throw new BadRequestException('Unknown role');
    return roles;
  }

  private async findWarehouses(ids: readonly number[]) {
    if (ids.length === 0) return [];
    const warehouses = await this.prisma.client.warehouse.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, code: true },
    });
    if (warehouses.length !== ids.length) throw new BadRequestException('Unknown warehouse');
    return warehouses;
  }
}

function toListItem(user: UserWithList): UserListItem {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    team: { key: user.team.key as TeamKey, name: user.team.name },
    roles: user.roles
      .map((r) => r.role.key)
      .filter(isRoleKey)
      .sort(),
    status: userStatus(user),
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
  };
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value));
}

async function revokeUnusedLinks(db: Db, userId: number): Promise<void> {
  await db.passwordToken.updateMany({
    where: { userId, usedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

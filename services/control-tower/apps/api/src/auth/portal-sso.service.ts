import { timingSafeEqual } from 'node:crypto';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ROLE_KEYS, TEAM_KEYS } from '@dss/shared';
import { AuditService } from '../audit/audit.service.js';
import type { ClientInfo } from '../common/client-info.js';
import { PrismaService } from '../database/prisma.service.js';
import { SessionService } from './session.service.js';

/** A DSS Portal user, as the portal server vouches for them. */
export interface PortalUser {
  username: string;
  fullName: string;
  role: 'admin' | 'manager';
}

/**
 * Single sign-on from the EFL DSS Portal (Module 3).
 * The portal server (never a browser) sends the signed-in portal user with the shared
 * secret PORTAL_SSO_SECRET. The person is matched by externalId `portal:<username>`,
 * or linked once to an existing account with the same e-mail; otherwise an account is
 * made for them (portal admin = Administrator + DSS Member, manager = DSS Member).
 * After that, roles, warehouses and access are managed in the Control Tower as usual.
 */
@Injectable()
export class PortalSsoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  /** Throws unless the request carries the portal's secret. No secret set = no single sign-on. */
  checkSecret(given: string | undefined): void {
    const secret = this.config.get<string>('PORTAL_SSO_SECRET');
    if (!secret) throw new NotFoundException();
    const a = Buffer.from(String(given ?? ''));
    const b = Buffer.from(secret);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new ForbiddenException();
  }

  async signIn(portal: PortalUser, client: ClientInfo): Promise<{ token: string }> {
    const db = this.prisma.client;
    const username = portal.username.trim().toLowerCase();
    const externalId = `portal:${username}`;
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(username)
      ? username
      : `${username}@dss-portal.local`;

    let user =
      (await db.user.findUnique({ where: { externalId } })) ??
      (await db.user.findUnique({ where: { email } }));

    if (user && !user.externalId) {
      // Same e-mail as an existing Control Tower account: link it to the portal user once.
      user = await db.user.update({ where: { id: user.id }, data: { externalId } });
    } else if (user && user.externalId !== externalId) {
      throw new ForbiddenException('This e-mail belongs to another account.');
    }

    if (!user) user = await this.createUser(portal, email, externalId);
    if (!user.isActive) {
      throw new ForbiddenException('Your Control Tower account is disabled. Ask an administrator.');
    }

    const userId = user.id;
    const session = await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
      const created = await this.sessions.create(userId, client, tx);
      await this.audit.record(
        {
          actorUserId: userId,
          action: 'AUTH_LOGIN_SUCCESS',
          entityType: 'User',
          entityId: userId,
          after: { sessionId: created.sessionId, via: 'dss-portal', portalUser: username },
          ipAddress: client.ipAddress,
        },
        tx,
      );
      return created;
    });
    return { token: session.token };
  }

  private async createUser(portal: PortalUser, email: string, externalId: string) {
    const db = this.prisma.client;
    const [team, adminRole, memberRole] = await Promise.all([
      db.team.findUnique({ where: { key: TEAM_KEYS.DSS } }),
      db.role.findUnique({ where: { key: ROLE_KEYS.ADMIN } }),
      db.role.findUnique({ where: { key: ROLE_KEYS.DSS_MEMBER } }),
    ]);
    if (!team || !adminRole || !memberRole) throw new Error('Starting data is missing (db:seed).');
    const roleIds = portal.role === 'admin' ? [adminRole.id, memberRole.id] : [memberRole.id];

    return db.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email,
          fullName: portal.fullName.trim().slice(0, 150) || portal.username,
          teamId: team.id,
          authProvider: 'DSS_PORTAL',
          externalId,
          roles: { create: roleIds.map((roleId) => ({ roleId })) },
        },
      });
      await this.audit.record(
        {
          actorUserId: null,
          action: 'USER_CREATED',
          entityType: 'User',
          entityId: created.id,
          after: { email, fullName: created.fullName, team: TEAM_KEYS.DSS, via: 'dss-portal' },
          ipAddress: null,
        },
        tx,
      );
      return created;
    });
  }
}

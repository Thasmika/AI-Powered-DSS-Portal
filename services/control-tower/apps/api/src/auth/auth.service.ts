import { HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { hashPassword, needsRehash, verifyAgainstDummy, verifyPassword } from '@dss/server';
import type { CurrentUser, LoginRequest } from '@dss/shared';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { ClientInfo } from '../common/client-info.js';
import { FixedWindowLimiter } from '../common/rate-limiter.js';
import { PrismaService } from '../database/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { SessionService } from './session.service.js';

/** 10 sign-in attempts per minute from one address (N-10). */
const loginLimiter = new FixedWindowLimiter(10, 60_000);

/**
 * Sign-in flow (Step 2 guide section 9.3).
 * Every failure gives the same message and takes about the same time, so a
 * stranger cannot find out which e-mail addresses have accounts.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly sessions: SessionService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async login(
    input: LoginRequest,
    client: ClientInfo,
  ): Promise<{ token: string; user: CurrentUser }> {
    if (!loginLimiter.hit(client.ipAddress ?? 'unknown')) {
      throw new HttpException(
        'Too many sign-in attempts. Wait a minute and try again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const db = this.prisma.client;
    const user = await db.user.findUnique({ where: { email: input.email } });

    if (!user || !user.isActive || !user.passwordHash || user.authProvider !== 'LOCAL') {
      await verifyAgainstDummy(input.password);
      await this.recordFailure(null, input.email, notUsableReason(user), client);
      throw await this.genericFailure();
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await verifyAgainstDummy(input.password);
      await this.recordFailure(user.id, input.email, 'locked', client);
      throw await this.genericFailure();
    }

    if (!(await verifyPassword(input.password, user.passwordHash))) {
      await this.countFailure(user.id, input.email, client);
      throw await this.genericFailure();
    }

    const rehash = needsRehash(user.passwordHash) ? await hashPassword(input.password) : null;

    const session = await db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: new Date(),
          ...(rehash ? { passwordHash: rehash } : {}),
        },
      });
      const created = await this.sessions.create(user.id, client, tx);
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'AUTH_LOGIN_SUCCESS',
          entityType: 'User',
          entityId: user.id,
          after: { sessionId: created.sessionId, userAgent: client.userAgent },
          ipAddress: client.ipAddress,
        },
        tx,
      );
      return created;
    });

    const current = await this.access.loadCurrentUser(user.id);
    if (!current) throw await this.genericFailure();
    return { token: session.token, user: current };
  }

  async logout(caller: { id: number; sessionId: number }, client: ClientInfo): Promise<void> {
    await this.prisma.client.$transaction(async (tx) => {
      await this.sessions.end(caller.sessionId, 'LOGOUT', tx);
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'AUTH_LOGOUT',
          entityType: 'User',
          entityId: caller.id,
          ipAddress: client.ipAddress,
        },
        tx,
      );
    });
  }

  /**
   * Adds one failed attempt in a single database statement, so two attempts at
   * the same moment are both counted. At the limit the account locks.
   * Also used by change-password, where a wrong current password counts too (9.6).
   */
  async countFailure(userId: number, email: string, client: ClientInfo): Promise<void> {
    const lockAfter = await this.settings.getNumber('auth.lockAfterFailures');
    const lockMinutes = await this.settings.getNumber('auth.lockMinutes');

    await this.prisma.client.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: { failedLoginCount: { increment: 1 } },
        select: { failedLoginCount: true },
      });
      await this.recordFailure(userId, email, 'wrong_password', client, tx);

      if (updated.failedLoginCount >= lockAfter) {
        const lockedUntil = new Date(Date.now() + lockMinutes * 60_000);
        await tx.user.update({
          where: { id: userId },
          data: { failedLoginCount: 0, lockedUntil },
        });
        await this.audit.record(
          {
            actorUserId: null,
            action: 'AUTH_ACCOUNT_LOCKED',
            entityType: 'User',
            entityId: userId,
            after: { lockedUntil, failedAttempts: updated.failedLoginCount },
            ipAddress: client.ipAddress,
          },
          tx,
        );
      }
    });
  }

  private async recordFailure(
    userId: number | null,
    email: string,
    reason: string,
    client: ClientInfo,
    tx?: Parameters<AuditService['record']>[1],
  ): Promise<void> {
    await this.audit.record(
      {
        actorUserId: null,
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'User',
        entityId: userId ?? email,
        after: { email, reason, userAgent: client.userAgent },
        ipAddress: client.ipAddress,
      },
      tx,
    );
  }

  private async genericFailure(): Promise<UnauthorizedException> {
    const lockAfter = await this.settings.getNumber('auth.lockAfterFailures');
    const lockMinutes = await this.settings.getNumber('auth.lockMinutes');
    return new UnauthorizedException(
      `Invalid e-mail or password. After ${lockAfter} failed attempts the account is locked for ${lockMinutes} minutes.`,
    );
  }
}

function notUsableReason(
  user: { isActive: boolean; passwordHash: string | null; authProvider: string } | null,
): string {
  if (!user) return 'unknown_email';
  if (!user.isActive) return 'disabled';
  if (!user.passwordHash) return 'no_password_yet';
  return 'not_local_account';
}

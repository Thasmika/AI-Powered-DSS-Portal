import { BadRequestException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { hashPassword, hashToken, verifyPassword } from '@dss/server';
import {
  type ChangePasswordRequest,
  type CheckLinkResponse,
  checkPassword,
  maskEmail,
  passwordProblemMessages,
  type SetPasswordRequest,
} from '@dss/shared';
import { AuditService } from '../audit/audit.service.js';
import type { ClientInfo } from '../common/client-info.js';
import { queuePasswordLink } from '../common/jobs.js';
import { FixedWindowLimiter } from '../common/rate-limiter.js';
import { PrismaService } from '../database/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { AuthService } from './auth.service.js';
import { SessionService } from './session.service.js';

/** 5 forgot-password requests per minute from one address (N-10). */
const forgotLimiter = new FixedWindowLimiter(5, 60_000);
/** Link pages: generous for real use, but stops scripted guessing. */
const linkLimiter = new FixedWindowLimiter(20, 60_000);

const INVALID_LINK = 'This link is invalid, already used or expired. Ask for a new one.';

/** Set password from a link, forgot password, change password (Step 2 guide 9.2, 9.5, 9.6). */
@Injectable()
export class PasswordService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  async checkLink(token: string, client: ClientInfo): Promise<CheckLinkResponse> {
    limit(linkLimiter, client);
    const found = await this.findUsableToken(token);
    if (!found) return { valid: false };
    return {
      valid: true,
      purpose: found.purpose,
      maskedEmail: maskEmail(found.user.email),
      passwordMinLength: await this.settings.getNumber('auth.passwordMinLength'),
    };
  }

  async setPassword(input: SetPasswordRequest, client: ClientInfo): Promise<void> {
    limit(linkLimiter, client);
    const found = await this.findUsableToken(input.token);
    if (!found) throw new BadRequestException(INVALID_LINK);

    await this.assertPasswordRule(input.password, found.user.email);
    const passwordHash = await hashPassword(input.password);

    await this.prisma.client.$transaction(async (tx) => {
      // Only succeeds once, even if the form is sent twice at the same moment.
      const claimed = await tx.passwordToken.updateMany({
        where: { id: found.id, usedAt: null, revokedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) throw new BadRequestException(INVALID_LINK);

      await tx.passwordToken.updateMany({
        where: { userId: found.userId, usedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.user.update({
        where: { id: found.userId },
        data: {
          passwordHash,
          passwordChangedAt: new Date(),
          failedLoginCount: 0,
          lockedUntil: null,
        },
      });
      if (found.purpose === 'RESET') {
        await this.sessions.endAllForUser(found.userId, 'PASSWORD_RESET', { db: tx });
      }
      await this.audit.record(
        {
          actorUserId: found.userId,
          action: 'AUTH_PASSWORD_SET',
          entityType: 'User',
          entityId: found.userId,
          after: { purpose: found.purpose },
          ipAddress: client.ipAddress,
        },
        tx,
      );
    });
  }

  /**
   * Always ends without an error, whatever the e-mail, so the answer never
   * reveals whether an account exists. Only the rate limit per address answers 429.
   */
  async forgotPassword(email: string, client: ClientInfo): Promise<void> {
    limit(forgotLimiter, client);

    const user = await this.prisma.client.user.findUnique({ where: { email } });
    if (!user || !user.isActive || user.authProvider !== 'LOCAL') return;

    const perHour = await this.settings.getNumber('auth.resetRequestsPerHour');
    const recent = await this.prisma.client.auditLog.count({
      where: {
        action: 'AUTH_RESET_REQUESTED',
        entityType: 'User',
        entityId: String(user.id),
        occurredAt: { gte: new Date(Date.now() - 3_600_000) },
      },
    });
    if (recent >= perHour) return;

    await this.prisma.client.$transaction(async (tx) => {
      await this.audit.record(
        {
          actorUserId: null,
          action: 'AUTH_RESET_REQUESTED',
          entityType: 'User',
          entityId: user.id,
          ipAddress: client.ipAddress,
        },
        tx,
      );
      await queuePasswordLink(tx, { userId: user.id, purpose: 'RESET', requestedById: null });
    });
  }

  async changePassword(
    caller: { id: number; email: string; sessionId: number },
    input: ChangePasswordRequest,
    client: ClientInfo,
  ): Promise<void> {
    const user = await this.prisma.client.user.findUniqueOrThrow({ where: { id: caller.id } });

    if (!user.passwordHash || !(await verifyPassword(input.currentPassword, user.passwordHash))) {
      await this.auth.countFailure(user.id, user.email, client);
      throw new BadRequestException({
        message: 'Some fields are missing or invalid',
        issues: [{ field: 'currentPassword', message: 'Your current password is not correct' }],
      });
    }
    if (input.newPassword === input.currentPassword) {
      throw new BadRequestException({
        message: 'Some fields are missing or invalid',
        issues: [
          { field: 'newPassword', message: 'Choose a password different from the current one' },
        ],
      });
    }
    await this.assertPasswordRule(input.newPassword, user.email);
    const passwordHash = await hashPassword(input.newPassword);

    await this.prisma.client.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, passwordChangedAt: new Date(), failedLoginCount: 0 },
      });
      const ended = await this.sessions.endAllForUser(user.id, 'PASSWORD_CHANGED', {
        keepSessionId: caller.sessionId,
        db: tx,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'AUTH_PASSWORD_CHANGED',
          entityType: 'User',
          entityId: user.id,
          after: { otherSessionsEnded: ended },
          ipAddress: client.ipAddress,
        },
        tx,
      );
    });
  }

  /** An unused, unrevoked, unexpired code whose user is active and signs in locally. */
  private async findUsableToken(token: string) {
    const found = await this.prisma.client.passwordToken.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: { select: { email: true, isActive: true, authProvider: true } } },
    });
    if (
      !found ||
      found.usedAt ||
      found.revokedAt ||
      found.expiresAt <= new Date() ||
      !found.user.isActive ||
      found.user.authProvider !== 'LOCAL'
    ) {
      return null;
    }
    return found;
  }

  private async assertPasswordRule(password: string, email: string): Promise<void> {
    const minLength = await this.settings.getNumber('auth.passwordMinLength');
    const problems = checkPassword(password, { email, minLength });
    if (problems.length > 0) {
      throw new BadRequestException({
        message: 'The password does not meet the rules',
        issues: passwordProblemMessages(problems, minLength).map((message) => ({
          field: 'password',
          message,
        })),
      });
    }
  }
}

function limit(limiter: FixedWindowLimiter, client: ClientInfo): void {
  if (!limiter.hit(client.ipAddress ?? 'unknown')) {
    throw new HttpException(
      'Too many requests. Wait a minute and try again.',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

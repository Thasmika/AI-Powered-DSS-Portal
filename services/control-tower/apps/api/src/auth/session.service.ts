import { Injectable } from '@nestjs/common';
import { createToken, hashToken } from '@dss/server';
import type { SessionTiming } from '@dss/shared';
import { PrismaService } from '../database/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { Db } from '../audit/audit.service.js';
import { needsTouch, sessionExpiry, sessionState } from './session-rules.js';

export type SessionEndReason =
  'LOGOUT' | 'IDLE' | 'EXPIRED' | 'ADMIN' | 'DISABLED' | 'PASSWORD_CHANGED' | 'PASSWORD_RESET';

/**
 * Server-side sessions (D1). The browser keeps the raw token in an HttpOnly
 * cookie; the database keeps only its SHA-256 hash, so a copy of the database
 * cannot be used to sign in.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async create(
    userId: number,
    client: { ipAddress: string | null; userAgent: string | null },
    db: Db = this.prisma.client,
  ): Promise<{ token: string; sessionId: number }> {
    const token = createToken();
    const now = new Date();
    const maxHours = await this.settings.getNumber('auth.maxSessionHours');
    const session = await db.session.create({
      data: {
        tokenHash: hashToken(token),
        userId,
        createdAt: now,
        lastSeenAt: now,
        expiresAt: sessionExpiry(now, maxHours),
        ipAddress: client.ipAddress,
        userAgent: client.userAgent,
      },
    });
    return { token, sessionId: session.id };
  }

  /**
   * Checks a cookie value. Returns the session if it is still valid; otherwise
   * records why it ended and returns null.
   */
  async validate(
    token: string,
    options: { touch: boolean } = { touch: true },
  ): Promise<{ sessionId: number; userId: number } | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;

    const session = await this.prisma.client.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: { select: { isActive: true } } },
    });
    if (!session) return null;

    const now = new Date();
    const idleMinutes = await this.settings.getNumber('auth.idleTimeoutMinutes');
    const state = sessionState(session, now, idleMinutes);

    if (state === 'ENDED') return null;
    if (state !== 'ACTIVE') {
      await this.end(session.id, state);
      return null;
    }
    if (!session.user.isActive) {
      await this.end(session.id, 'DISABLED');
      return null;
    }

    if (options.touch && needsTouch(session.lastSeenAt, now)) {
      await this.prisma.client.session.update({
        where: { id: session.id },
        data: { lastSeenAt: now },
      });
    }
    return { sessionId: session.id, userId: session.userId };
  }

  /** When the session ends if nobody uses it, and when it ends anyway. */
  async timing(sessionId: number): Promise<SessionTiming> {
    const [session, idleMinutes] = await Promise.all([
      this.prisma.client.session.findUniqueOrThrow({
        where: { id: sessionId },
        select: { lastSeenAt: true, expiresAt: true },
      }),
      this.settings.getNumber('auth.idleTimeoutMinutes'),
    ]);
    const idleEndsAt = new Date(session.lastSeenAt.getTime() + idleMinutes * 60_000);
    return {
      endsAt: new Date(Math.min(idleEndsAt.getTime(), session.expiresAt.getTime())).toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      now: new Date().toISOString(),
    };
  }

  async end(
    sessionId: number,
    reason: SessionEndReason,
    db: Db = this.prisma.client,
  ): Promise<void> {
    await db.session.updateMany({
      where: { id: sessionId, endedAt: null },
      data: { endedAt: new Date(), endReason: reason },
    });
  }

  /** Signs a person out everywhere, optionally keeping the current session. Returns how many ended. */
  async endAllForUser(
    userId: number,
    reason: SessionEndReason,
    options: { keepSessionId?: number; db?: Db } = {},
  ): Promise<number> {
    const db = options.db ?? this.prisma.client;
    const result = await db.session.updateMany({
      where: {
        userId,
        endedAt: null,
        ...(options.keepSessionId ? { id: { not: options.keepSessionId } } : {}),
      },
      data: { endedAt: new Date(), endReason: reason },
    });
    return result.count;
  }
}

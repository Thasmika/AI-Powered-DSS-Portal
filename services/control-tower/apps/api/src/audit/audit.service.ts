import { Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@dss/db';
import { PrismaService } from '../database/prisma.service.js';

/** Either the normal client or the client inside a $transaction. */
export type Db = PrismaClient | Prisma.TransactionClient;

export interface AuditEntry {
  /** The person who did it. Empty for the system set-up or an unknown caller. */
  actorUserId: number | null;
  /** For example AUTH_LOGIN_SUCCESS, USER_CREATED (Step 2 guide section 7.6). */
  action: string;
  entityType: string;
  entityId: string | number;
  before?: unknown;
  after?: unknown;
  ipAddress?: string | null;
}

/**
 * Field names that must never reach the audit log (section 7.6). Session codes are
 * always named token or tokenHash, so harmless fields like sessionId are kept.
 */
const SECRET_FIELD = /password|token|hash|secret/i;

/** Removes secret fields at any depth, in case a caller passes them by mistake. */
export function removeSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(removeSecrets);
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !SECRET_FIELD.test(key))
        .map(([key, inner]) => [key, removeSecrets(inner)]),
    );
  }
  return value;
}

/**
 * The only way code writes to audit_logs (PLT-08).
 * Pass the transaction client when the change and its audit row must be saved together.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry, db: Db = this.prisma.client): Promise<void> {
    await db.auditLog.create({
      data: {
        actorUserId: entry.actorUserId,
        action: entry.action,
        entityType: entry.entityType,
        entityId: String(entry.entityId),
        beforeValue:
          entry.before === undefined
            ? undefined
            : (removeSecrets(entry.before) as Prisma.InputJsonValue),
        afterValue:
          entry.after === undefined
            ? undefined
            : (removeSecrets(entry.after) as Prisma.InputJsonValue),
        ipAddress: entry.ipAddress ?? null,
      },
    });
  }
}

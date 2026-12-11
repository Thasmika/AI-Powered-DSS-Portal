import { Injectable, NotFoundException } from '@nestjs/common';
import type { ReportGrantRequest, ReportGrantRow } from '@dss/shared';
import { AuditService } from '../audit/audit.service.js';
import type { Caller } from '../common/caller.js';
import type { ClientInfo } from '../common/client-info.js';
import { PrismaService } from '../database/prisma.service.js';
import { UsersService } from './users.service.js';

/**
 * Per-user export rights (Step 2 guide 8.4): Default, Give or Remove for each report.
 * Default deletes the user's row, so the role defaults apply again.
 */
@Injectable()
export class ReportGrantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly users: UsersService,
  ) {}

  async list(userId: number): Promise<ReportGrantRow[]> {
    const db = this.prisma.client;
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { roles: { select: { roleId: true } } },
    });
    if (!user) throw new NotFoundException('User not found');

    const [reports, roleGrants, overrides] = await Promise.all([
      db.report.findMany({
        include: { module: { select: { isEnabled: true } } },
        orderBy: { sortOrder: 'asc' },
      }),
      db.roleReportGrant.findMany({
        where: { roleId: { in: user.roles.map((r) => r.roleId) } },
        select: { reportId: true },
      }),
      db.userReportGrant.findMany({ where: { userId } }),
    ]);
    const byDefault = new Set(roleGrants.map((g) => g.reportId));
    const overrideFor = new Map(overrides.map((o) => [o.reportId, o]));

    return reports.map((report) => {
      const override = overrideFor.get(report.id) ?? null;
      const given = override ? override.effect === 'GRANT' : byDefault.has(report.id);
      return {
        key: report.key,
        name: report.name,
        category: report.category,
        description: report.description,
        byDefault: byDefault.has(report.id),
        override: override?.effect ?? null,
        reason: override?.reason ?? null,
        effective: given && report.isActive && report.module.isEnabled,
      };
    });
  }

  async set(
    caller: Caller,
    userId: number,
    reportKey: string,
    body: ReportGrantRequest,
    client: ClientInfo,
  ): Promise<ReportGrantRow[]> {
    await this.users.findChangeableTarget(caller, userId);
    const db = this.prisma.client;
    const report = await db.report.findUnique({ where: { key: reportKey } });
    if (!report) throw new NotFoundException('Report not found');

    const existing = await db.userReportGrant.findUnique({
      where: { userId_reportId: { userId, reportId: report.id } },
    });
    const before = existing?.effect ?? 'DEFAULT';
    const reason = body.reason || null;

    if (before !== body.effect || (existing && existing.reason !== reason)) {
      await db.$transaction(async (tx) => {
        if (body.effect === 'DEFAULT') {
          await tx.userReportGrant.deleteMany({ where: { userId, reportId: report.id } });
        } else {
          await tx.userReportGrant.upsert({
            where: { userId_reportId: { userId, reportId: report.id } },
            create: {
              userId,
              reportId: report.id,
              effect: body.effect,
              reason,
              grantedById: caller.id,
            },
            update: { effect: body.effect, reason, grantedById: caller.id },
          });
        }
        await this.audit.record(
          {
            actorUserId: caller.id,
            action: 'REPORT_GRANT_CHANGED',
            entityType: 'User',
            entityId: userId,
            before: { report: reportKey, effect: before },
            after: { report: reportKey, effect: body.effect, reason },
            ipAddress: client.ipAddress,
          },
          tx,
        );
      });
    }
    return this.list(userId);
  }
}

import { Injectable, NotFoundException } from '@nestjs/common';
import {
  isNotificationKind,
  NOTIFICATION_KINDS,
  NOTIFICATION_TEMPLATE_DEFAULTS,
  type NotificationKind,
  type NotificationListView,
  type NotificationTemplateView,
  type UpdateNotificationTemplateRequest,
} from '@dss/shared';
import { AuditService } from '../audit/audit.service.js';
import type { Caller } from '../common/caller.js';
import type { ClientInfo } from '../common/client-info.js';
import { PrismaService } from '../database/prisma.service.js';

/** The bell shows this many of the latest notices. */
const LIST_SIZE = 30;

/** The in-app notices of the person calling, and the templates (Step 8, PLT-07). */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(caller: Caller, unreadOnly: boolean): Promise<NotificationListView> {
    const db = this.prisma.client;
    const [unread, rows] = await Promise.all([
      db.notification.count({ where: { userId: caller.id, readAt: null } }),
      db.notification.findMany({
        where: { userId: caller.id, ...(unreadOnly ? { readAt: null } : {}) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: LIST_SIZE,
      }),
    ]);
    return {
      unread,
      items: rows.map((n) => ({
        id: n.id,
        kind: n.kind as NotificationKind,
        title: n.title,
        body: n.body,
        link: n.link,
        createdAt: n.createdAt.toISOString(),
        readAt: n.readAt?.toISOString() ?? null,
      })),
    };
  }

  async unreadCount(caller: Caller): Promise<{ unread: number }> {
    const unread = await this.prisma.client.notification.count({
      where: { userId: caller.id, readAt: null },
    });
    return { unread };
  }

  /** Someone else's notice answers 404, as if it did not exist. */
  async markRead(caller: Caller, id: number): Promise<void> {
    const changed = await this.prisma.client.notification.updateMany({
      where: { id, userId: caller.id },
      data: { readAt: new Date() },
    });
    if (changed.count === 0) throw new NotFoundException('Notice not found');
  }

  async markAllRead(caller: Caller): Promise<{ marked: number }> {
    const changed = await this.prisma.client.notification.updateMany({
      where: { userId: caller.id, readAt: null },
      data: { readAt: new Date() },
    });
    return { marked: changed.count };
  }

  async templates(): Promise<NotificationTemplateView[]> {
    const rows = await this.prisma.client.notificationTemplate.findMany({
      include: { updatedBy: { select: { fullName: true } } },
    });
    const byKey = new Map(rows.map((r) => [r.key, r]));
    return NOTIFICATION_KINDS.map((kind) => {
      const fallback = NOTIFICATION_TEMPLATE_DEFAULTS[kind];
      const row = byKey.get(kind);
      const subject = row?.subject ?? fallback.subject;
      const body = row?.body ?? fallback.body;
      return {
        ...fallback,
        subject,
        body,
        sendInApp: row?.sendInApp ?? true,
        sendEmail: row?.sendEmail ?? true,
        changed: subject !== fallback.subject || body !== fallback.body,
        updatedAt: row?.updatedAt.toISOString() ?? null,
        updatedBy: row?.updatedBy?.fullName ?? null,
      };
    });
  }

  async updateTemplate(
    caller: Caller,
    key: string,
    body: UpdateNotificationTemplateRequest,
    info: ClientInfo,
  ): Promise<NotificationTemplateView> {
    if (!isNotificationKind(key)) throw new NotFoundException('Template not found');
    const before = (await this.templates()).find((t) => t.kind === key)!;
    await this.prisma.client.$transaction(async (tx) => {
      await tx.notificationTemplate.upsert({
        where: { key },
        create: { key, ...body, updatedById: caller.id },
        update: { ...body, updatedById: caller.id },
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'NOTIFICATION_TEMPLATE_CHANGED',
          entityType: 'NotificationTemplate',
          entityId: key,
          before: {
            subject: before.subject,
            body: before.body,
            sendInApp: before.sendInApp,
            sendEmail: before.sendEmail,
          },
          after: body,
          ipAddress: info.ipAddress,
        },
        tx,
      );
    });
    return (await this.templates()).find((t) => t.kind === key)!;
  }
}

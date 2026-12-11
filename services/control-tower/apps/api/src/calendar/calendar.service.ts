import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  addSlaDays,
  type CreateHolidayRequest,
  dateKeyOf,
  type HolidaySet,
  type HolidayView,
} from '@dss/shared';
import { AuditService } from '../audit/audit.service.js';
import type { Caller } from '../common/caller.js';
import type { ClientInfo } from '../common/client-info.js';
import { PrismaService } from '../database/prisma.service.js';

const CACHE_MS = 60_000;

function toView(row: { id: number; date: Date; name: string }): HolidayView {
  return { id: row.id, date: row.date.toISOString().slice(0, 10), name: row.name };
}

/**
 * Holidays and SLA due dates (C-20). Later steps call dueDate() when a stage starts;
 * the result is stored on the stage, so a holiday added later does not move it (A-06).
 */
@Injectable()
export class CalendarService {
  private cached: { set: HolidaySet; readAt: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async holidaySet(): Promise<HolidaySet> {
    if (this.cached && Date.now() - this.cached.readAt < CACHE_MS) return this.cached.set;
    const rows = await this.prisma.client.holiday.findMany({ select: { date: true } });
    const set = new Set(rows.map((row) => row.date.toISOString().slice(0, 10)));
    this.cached = { set, readAt: Date.now() };
    return set;
  }

  async dueDate(start: Date, slaDays: number): Promise<Date> {
    return addSlaDays(start, slaDays, { holidays: await this.holidaySet() });
  }

  async list(year?: number): Promise<HolidayView[]> {
    const rows = await this.prisma.client.holiday.findMany({
      where: year
        ? {
            date: {
              gte: new Date(`${year}-01-01T00:00:00Z`),
              lt: new Date(`${year + 1}-01-01T00:00:00Z`),
            },
          }
        : {},
      orderBy: { date: 'asc' },
    });
    return rows.map(toView);
  }

  async add(caller: Caller, body: CreateHolidayRequest, info: ClientInfo): Promise<HolidayView> {
    const date = new Date(`${body.date}T00:00:00Z`);
    const db = this.prisma.client;
    if (await db.holiday.findUnique({ where: { date }, select: { id: true } })) {
      throw new ConflictException('This day is already a holiday');
    }
    const row = await db.$transaction(async (tx) => {
      const created = await tx.holiday.create({
        data: { date, name: body.name, createdById: caller.id },
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'HOLIDAY_ADDED',
          entityType: 'Holiday',
          entityId: created.id,
          after: body,
          ipAddress: info.ipAddress,
        },
        tx,
      );
      return created;
    });
    this.cached = null;
    return toView(row);
  }

  /** Only future holidays can be removed; past ones explain SLA figures already counted. */
  async remove(caller: Caller, id: number, info: ClientInfo): Promise<void> {
    const db = this.prisma.client;
    const row = await db.holiday.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Holiday not found');
    const view = toView(row);
    if (view.date <= dateKeyOf(new Date())) {
      throw new BadRequestException('Only future holidays can be removed');
    }
    await db.$transaction(async (tx) => {
      await tx.holiday.delete({ where: { id } });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'HOLIDAY_REMOVED',
          entityType: 'Holiday',
          entityId: id,
          before: { date: view.date, name: view.name },
          ipAddress: info.ipAddress,
        },
        tx,
      );
    });
    this.cached = null;
  }
}

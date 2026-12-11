import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  effectiveSettingValue,
  type SettingKey,
  settingDefinition,
  SETTINGS,
  settingValueProblem,
  type SettingView,
} from '@dss/shared';
import { AuditService } from '../audit/audit.service.js';
import type { Caller } from '../common/caller.js';
import type { ClientInfo } from '../common/client-info.js';
import { PrismaService } from '../database/prisma.service.js';

/** A changed setting takes effect within this time, without restarting the API. */
const CACHE_MS = 60_000;

/**
 * Reads values the administrator can change (settings table, N-01).
 * Falls back to the default in @dss/shared if a row is missing or invalid.
 */
@Injectable()
export class SettingsService {
  private readonly cache = new Map<SettingKey, { value: number; readAt: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getNumber(key: SettingKey): Promise<number> {
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.readAt < CACHE_MS) return cached.value;

    const row = await this.prisma.client.setting.findUnique({ where: { key } });
    const value = effectiveSettingValue(key, row?.value);
    this.cache.set(key, { value, readAt: Date.now() });
    return value;
  }

  async list(): Promise<SettingView[]> {
    const rows = await this.prisma.client.setting.findMany({
      include: { updatedBy: { select: { fullName: true } } },
    });
    const byKey = new Map(rows.map((row) => [row.key, row]));
    return SETTINGS.map((definition) => {
      const row = byKey.get(definition.key);
      return {
        ...definition,
        value: effectiveSettingValue(definition.key, row?.value),
        updatedAt: row?.updatedBy ? row.updatedAt.toISOString() : null,
        updatedBy: row?.updatedBy?.fullName ?? null,
      };
    });
  }

  async update(
    caller: Caller,
    key: string,
    value: number,
    client: ClientInfo,
  ): Promise<SettingView> {
    const definition = settingDefinition(key);
    if (!definition) throw new NotFoundException('Setting not found');
    const problem = settingValueProblem(key, value);
    if (problem) {
      throw new BadRequestException({
        message: problem,
        issues: [{ field: 'value', message: problem }],
      });
    }

    const before = await this.getNumber(definition.key).catch(() => definition.defaultValue);
    await this.prisma.client.$transaction(async (tx) => {
      await tx.setting.upsert({
        where: { key },
        update: { value, updatedById: caller.id },
        create: { key, value, description: definition.description, updatedById: caller.id },
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'SETTING_CHANGED',
          entityType: 'Setting',
          entityId: key,
          before: { value: before },
          after: { value },
          ipAddress: client.ipAddress,
        },
        tx,
      );
    });
    this.clearCache();
    const updated = (await this.list()).find((setting) => setting.key === key);
    if (!updated) throw new NotFoundException('Setting not found');
    return updated;
  }

  /** Forget cached values, for example after an administrator changes a setting. */
  clearCache(): void {
    this.cache.clear();
  }
}

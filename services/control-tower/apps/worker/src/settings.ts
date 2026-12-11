import type { PrismaClient } from '@dss/db';
import { effectiveSettingValue, type SettingKey } from '@dss/shared';

/** Reads a number from the settings table, falling back to the default in @dss/shared. */
export async function getNumberSetting(prisma: PrismaClient, key: SettingKey): Promise<number> {
  const row = await prisma.setting.findUnique({ where: { key } });
  return effectiveSettingValue(key, row?.value);
}

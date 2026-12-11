import type { PrismaService } from '../database/prisma.service.js';

/**
 * The time each obsolete version stopped being used: when the next version took effect.
 * A version with no later effective version is left out.
 */
export async function obsoleteSinceByVersion(
  db: PrismaService['client'],
  sopIds?: readonly number[],
): Promise<Map<number, Date>> {
  const versions = await db.sopVersion.findMany({
    where: sopIds ? { sopId: { in: [...sopIds] } } : {},
    select: { id: true, sopId: true, versionNo: true, effectiveAt: true, documentStatus: true },
    orderBy: [{ sopId: 'asc' }, { versionNo: 'asc' }],
  });
  const result = new Map<number, Date>();
  const nextEffective = new Map<number, Date>();
  for (const version of versions.reverse()) {
    const next = nextEffective.get(version.sopId);
    if (version.documentStatus === 'OBSOLETE' && next) result.set(version.id, next);
    if (version.effectiveAt) nextEffective.set(version.sopId, version.effectiveAt);
  }
  return result;
}

import type { PrismaClient, TokenPurpose } from '@dss/db';
import { createToken, hashToken } from '@dss/server';
import { SETTING_KEYS } from '@dss/shared';
import { getNumberSetting } from '../settings.js';

export interface IssuedLink {
  link: string;
  expiresAt: Date;
}

/**
 * Creates a fresh one-time invite or reset code for a user (Step 2 guide 7.2, 9.1).
 *
 * - Older unused codes of the same purpose are revoked first, so only the newest link works.
 * - Only the hash is stored. The raw code exists only in the returned link (N-03).
 * - The code goes after "#" so browsers never send it to a server (N-04).
 */
export async function issuePasswordLink(
  prisma: PrismaClient,
  options: {
    userId: number;
    purpose: TokenPurpose;
    createdById: number | null;
    webBaseUrl: string;
  },
): Promise<IssuedLink> {
  const { userId, purpose, createdById, webBaseUrl } = options;

  const validMinutes =
    purpose === 'INVITE'
      ? (await getNumberSetting(prisma, SETTING_KEYS.AUTH_INVITE_LINK_HOURS)) * 60
      : await getNumberSetting(prisma, SETTING_KEYS.AUTH_RESET_LINK_MINUTES);

  const token = createToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + validMinutes * 60_000);

  await prisma.$transaction([
    prisma.passwordToken.updateMany({
      where: { userId, purpose, usedAt: null, revokedAt: null },
      data: { revokedAt: now },
    }),
    prisma.passwordToken.create({
      data: { tokenHash: hashToken(token), userId, purpose, expiresAt, createdById },
    }),
  ]);

  const base = webBaseUrl.replace(/\/+$/, '');
  return { link: `${base}/set-password#token=${token}`, expiresAt };
}

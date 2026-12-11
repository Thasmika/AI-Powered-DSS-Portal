/**
 * Creates the first administrator and prints the invite link in the terminal
 * (Step 2 guide section 6.2). Nobody exists yet who could create the account
 * on screen, and e-mail may not be configured, so the link is printed instead.
 *
 *   pnpm setup:admin --email you@efl.global --name "Your Name"
 *   pnpm setup:admin --email ... --name ... --force   (even if an admin exists)
 */
import { parseArgs } from 'node:util';
import { config } from 'dotenv';
import { createPrismaClient } from '@dss/db';
import { ROLE_KEYS, TEAM_KEYS } from '@dss/shared';
import { issuePasswordLink } from '../auth/password-links.js';

config({ path: '../../.env', quiet: true });

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    force: { type: 'boolean', default: false },
  },
});

const email = values.email?.trim().toLowerCase();
const fullName = values.name?.trim();

if (!email || !fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: pnpm setup:admin --email you@efl.global --name "Your Name" [--force]');
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;
const webBaseUrl = process.env.WEB_BASE_URL;
if (!databaseUrl || !webBaseUrl) {
  console.error('Missing required setting in .env: DATABASE_URL and WEB_BASE_URL');
  process.exit(1);
}

const prisma = createPrismaClient(databaseUrl);

try {
  const [team, adminRole, memberRole] = await Promise.all([
    prisma.team.findUnique({ where: { key: TEAM_KEYS.DSS } }),
    prisma.role.findUnique({ where: { key: ROLE_KEYS.ADMIN } }),
    prisma.role.findUnique({ where: { key: ROLE_KEYS.DSS_MEMBER } }),
  ]);
  if (!team || !adminRole || !memberRole) {
    throw new Error('Starting data is missing. Run "pnpm db:seed" first.');
  }

  const existingAdmin = await prisma.user.findFirst({
    where: { isActive: true, roles: { some: { roleId: adminRole.id } } },
  });
  if (existingAdmin && !values.force) {
    throw new Error(
      `An active administrator already exists (${existingAdmin.email}). Use --force to add another.`,
    );
  }
  if (await prisma.user.findUnique({ where: { email } })) {
    throw new Error(`A user with the e-mail ${email} already exists.`);
  }

  // The user, roles and audit row are written together, or not at all.
  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        email,
        fullName,
        teamId: team.id,
        roles: { create: [{ roleId: adminRole.id }, { roleId: memberRole.id }] },
      },
    });
    await tx.auditLog.create({
      data: {
        actorUserId: null, // system set-up
        action: 'USER_CREATED',
        entityType: 'user',
        entityId: String(created.id),
        afterValue: {
          email,
          fullName,
          team: TEAM_KEYS.DSS,
          roles: [ROLE_KEYS.ADMIN, ROLE_KEYS.DSS_MEMBER],
          warehouses: [],
          via: 'setup:admin',
        },
      },
    });
    return created;
  });

  const { link, expiresAt } = await issuePasswordLink(prisma, {
    userId: user.id,
    purpose: 'INVITE',
    createdById: null,
    webBaseUrl,
  });

  await prisma.auditLog.create({
    data: {
      actorUserId: null,
      action: 'AUTH_LINK_SENT',
      entityType: 'user',
      entityId: String(user.id),
      afterValue: { purpose: 'INVITE', recipient: 'terminal (setup:admin)' },
    },
  });

  console.log(`\nAdministrator created: ${fullName} <${email}> (user id ${user.id})`);
  console.log(`Open this link to set the password (valid until ${expiresAt.toISOString()}):\n`);
  console.log(`  ${link}\n`);
  console.log('Treat this link like a password: do not paste it into chat, e-mail or documents.');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}

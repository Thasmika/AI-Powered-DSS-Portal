/**
 * Made-up test users for every role (Step 2 guide section 6.3, N-13), and made-up clients (Step 3).
 * All share the password DEV_SEED_PASSWORD from .env, so testing needs no e-mail.
 * Refuses to run unless the database name ends in _dev or _test.
 *
 *   pnpm setup:dev-users
 *
 * Idempotent: users that already exist are left unchanged.
 */
import { config } from 'dotenv';
import { createPrismaClient } from '@dss/db';
import { hashPassword } from '@dss/server';
import { ROLE_KEYS, TEAM_KEYS, type RoleKey, type TeamKey } from '@dss/shared';

config({ path: '../../.env', quiet: true });

interface DevUser {
  email: string;
  fullName: string;
  team: TeamKey;
  roles: RoleKey[];
  warehouses?: string[];
  siteHeadOf?: string[];
}

/** Made-up people only (A-19). @example.com never delivers real e-mail. */
const DEV_USERS: DevUser[] = [
  {
    email: 'dss.manager@example.com',
    fullName: 'Test DSS Manager',
    team: TEAM_KEYS.DSS,
    roles: [ROLE_KEYS.DSS_MANAGER, ROLE_KEYS.ADMIN],
  },
  {
    email: 'dss.member1@example.com',
    fullName: 'Test DSS Member One',
    team: TEAM_KEYS.DSS,
    roles: [ROLE_KEYS.DSS_MEMBER],
  },
  {
    email: 'dss.member2@example.com',
    fullName: 'Test DSS Member Two',
    team: TEAM_KEYS.DSS,
    roles: [ROLE_KEYS.DSS_MEMBER],
  },
  {
    email: 'mbd.member@example.com',
    fullName: 'Test MBD Member',
    team: TEAM_KEYS.MBD,
    roles: [ROLE_KEYS.MBD_MEMBER],
  },
  {
    email: 'mbd.manager@example.com',
    fullName: 'Test MBD Team Manager',
    team: TEAM_KEYS.MBD,
    roles: [ROLE_KEYS.TEAM_MANAGER],
  },
  {
    email: 'sitehead.wh01@example.com',
    fullName: 'Test Site Head WH01',
    team: TEAM_KEYS.OPS,
    roles: [ROLE_KEYS.OPS_MEMBER],
    siteHeadOf: ['WH01'],
  },
  {
    email: 'sitehead.wh02@example.com',
    fullName: 'Test Site Head WH02 and WH03',
    team: TEAM_KEYS.OPS,
    roles: [ROLE_KEYS.OPS_MEMBER],
    siteHeadOf: ['WH02', 'WH03'],
  },
  {
    email: 'ops.supervisor@example.com',
    fullName: 'Test Operation Supervisor WH01',
    team: TEAM_KEYS.OPS,
    roles: [ROLE_KEYS.OPS_MEMBER],
    warehouses: ['WH01'],
  },
  {
    email: 'ops.nowarehouse@example.com',
    fullName: 'Test OPS Member Without Warehouse',
    team: TEAM_KEYS.OPS,
    roles: [ROLE_KEYS.OPS_MEMBER],
  },
  {
    email: 'reviewer@example.com',
    fullName: 'Test Internal Reviewer',
    team: TEAM_KEYS.REVIEWERS,
    roles: [ROLE_KEYS.REVIEWER],
  },
];

/**
 * Made-up clients, two per warehouse; SCA is served by two warehouses (Step 3 "done when").
 * The MBD test member owns the first six, so the MBD scope (D5) can be tested.
 */
const DEV_CLIENTS = 'ABCDEFGHIJKL'.split('').map((letter, index) => ({
  code: `SC${letter}`,
  name: `Sample Client ${letter} (made-up)`,
  warehouses: index === 0 ? ['WH01', 'WH02'] : [`WH0${(index % 6) + 1}`],
  mbdOwned: index < 6,
}));

const databaseUrl = process.env.DATABASE_URL;
const devPassword = process.env.DEV_SEED_PASSWORD;

if (!databaseUrl) {
  console.error('Missing required setting in .env: DATABASE_URL');
  process.exit(1);
}
const databaseName = new URL(databaseUrl).pathname.replace(/^\//, '');
if (process.env.APP_ENV === 'production' || !/_(dev|test)$/.test(databaseName)) {
  console.error(`Refusing to create test users in database "${databaseName}" (N-13).`);
  process.exit(1);
}
if (!devPassword || devPassword.length < 12) {
  console.error('Set DEV_SEED_PASSWORD in .env (at least 12 characters).');
  process.exit(1);
}

const prisma = createPrismaClient(databaseUrl);

try {
  const teams = new Map((await prisma.team.findMany()).map((t) => [t.key, t.id]));
  const roles = new Map((await prisma.role.findMany()).map((r) => [r.key, r.id]));
  const warehouses = new Map((await prisma.warehouse.findMany()).map((w) => [w.code, w.id]));
  if (teams.size === 0 || roles.size === 0 || warehouses.size === 0) {
    throw new Error('Starting data is missing. Run "pnpm db:seed" first.');
  }

  const passwordHash = await hashPassword(devPassword);
  let created = 0;

  for (const devUser of DEV_USERS) {
    if (await prisma.user.findUnique({ where: { email: devUser.email } })) {
      console.log(`  exists   ${devUser.email}`);
      continue;
    }

    await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: devUser.email,
          fullName: devUser.fullName,
          teamId: teams.get(devUser.team)!,
          passwordHash,
          passwordChangedAt: new Date(),
          roles: { create: devUser.roles.map((key) => ({ roleId: roles.get(key)! })) },
          warehouses: {
            create: (devUser.warehouses ?? []).map((code) => ({
              warehouseId: warehouses.get(code)!,
            })),
          },
        },
      });
      for (const code of devUser.siteHeadOf ?? []) {
        await tx.warehouse.update({ where: { code }, data: { siteHeadUserId: user.id } });
      }
      await tx.auditLog.create({
        data: {
          actorUserId: null,
          action: 'USER_CREATED',
          entityType: 'user',
          entityId: String(user.id),
          afterValue: {
            email: devUser.email,
            fullName: devUser.fullName,
            team: devUser.team,
            roles: devUser.roles,
            warehouses: devUser.warehouses ?? [],
            siteHeadOf: devUser.siteHeadOf ?? [],
            via: 'setup:dev-users',
          },
        },
      });
    });
    created++;
    console.log(`  created  ${devUser.email}  (${devUser.roles.join(', ')})`);
  }

  // N-19: once a DSS Manager exists, empty team leads point to them.
  const manager = await prisma.user.findUnique({ where: { email: 'dss.manager@example.com' } });
  if (manager) {
    await prisma.team.updateMany({ where: { leadUserId: null }, data: { leadUserId: manager.id } });
  }

  console.log(`\n${created} test user(s) created. Password for all: DEV_SEED_PASSWORD from .env`);

  const mbdOwner = await prisma.user.findUnique({ where: { email: 'mbd.member@example.com' } });
  let clientsCreated = 0;
  for (const client of DEV_CLIENTS) {
    if (await prisma.client.findUnique({ where: { code: client.code } })) continue;
    await prisma.client.create({
      data: {
        code: client.code,
        name: client.name,
        mbdOwnerUserId: client.mbdOwned ? (mbdOwner?.id ?? null) : null,
        warehouses: {
          create: client.warehouses.map((code) => ({ warehouseId: warehouses.get(code)! })),
        },
      },
    });
    clientsCreated++;
  }
  console.log(`${clientsCreated} made-up client(s) created (${DEV_CLIENTS.length} in the list)`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}

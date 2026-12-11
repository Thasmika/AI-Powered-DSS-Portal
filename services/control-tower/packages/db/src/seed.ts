/**
 * Starting data (Step 2 guide section 6.1). Run with: pnpm db:seed
 *
 * Idempotent: every row is found by its key and updated, so running the seed
 * again changes nothing. It never creates users (see setup:admin and
 * setup:dev-users in apps/worker).
 */
import { config } from 'dotenv';
import {
  DEFAULT_WORKFLOW_DEFINITIONS,
  REPORTS,
  ROLE_KEYS,
  ROLES,
  SETTINGS,
  SRI_LANKA_HOLIDAYS,
  TEAMS,
} from '@dss/shared';
import { createPrismaClient } from './index.js';

config({ path: '../../.env', quiet: true });

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('Missing required setting in .env: DATABASE_URL');
  process.exit(1);
}

const prisma = createPrismaClient(databaseUrl);

/** Placeholder warehouses; Step 3 updates the same rows (by code) with real names. */
const PLACEHOLDER_WAREHOUSES = ['WH01', 'WH02', 'WH03', 'WH04', 'WH05', 'WH06'];

async function seed(): Promise<void> {
  const sopModule = await prisma.module.upsert({
    where: { key: 'sop' },
    update: {},
    create: {
      key: 'sop',
      name: 'SOP Workflow Management',
      description: 'Module 1: SOP register, seven-stage workflow, evidence and archive',
      isEnabled: true,
      sortOrder: 1,
    },
  });
  console.log('Module: sop');

  for (const team of TEAMS) {
    await prisma.team.upsert({
      where: { key: team.key },
      update: { name: team.name },
      create: { key: team.key, name: team.name },
    });
  }
  console.log(`Teams: ${TEAMS.map((t) => t.key).join(', ')}`);

  const roleIds = new Map<string, number>();
  for (const role of ROLES) {
    const row = await prisma.role.upsert({
      where: { key: role.key },
      update: { name: role.name, description: role.description },
      create: { key: role.key, name: role.name, description: role.description },
    });
    roleIds.set(role.key, row.id);
  }
  console.log(`Roles: ${ROLES.length}`);

  let grantCount = 0;
  for (const [index, report] of REPORTS.entries()) {
    const row = await prisma.report.upsert({
      where: { key: report.key },
      update: {
        name: report.name,
        category: report.category,
        description: report.description,
        sortOrder: index + 1,
      },
      create: {
        key: report.key,
        name: report.name,
        category: report.category,
        description: report.description,
        moduleId: sopModule.id,
        sortOrder: index + 1,
      },
    });

    // Defaults for this report are replaced as a whole, so removing a role
    // from REPORTS also removes its default grant here.
    const wanted = report.defaultRoles.map((key) => roleIds.get(key)!);
    await prisma.roleReportGrant.deleteMany({
      where: { reportId: row.id, roleId: { notIn: wanted } },
    });
    for (const roleId of wanted) {
      await prisma.roleReportGrant.upsert({
        where: { roleId_reportId: { roleId, reportId: row.id } },
        update: {},
        create: { roleId, reportId: row.id },
      });
      grantCount++;
    }
  }
  console.log(`Reports: ${REPORTS.length}, default grants: ${grantCount}`);

  for (const [index, code] of PLACEHOLDER_WAREHOUSES.entries()) {
    await prisma.warehouse.upsert({
      where: { code },
      update: {},
      create: { code, name: `Warehouse ${index + 1}` },
    });
  }
  console.log(`Warehouses: ${PLACEHOLDER_WAREHOUSES.join(', ')} (placeholders until Step 3)`);

  for (const setting of SETTINGS) {
    // Existing values are kept: an administrator may have changed them.
    await prisma.setting.upsert({
      where: { key: setting.key },
      update: { description: setting.description },
      create: { key: setting.key, value: setting.defaultValue, description: setting.description },
    });
  }
  console.log(`Settings: ${SETTINGS.length}`);

  // Definitions are created once; afterwards the Workflows screen owns them (PLT-03).
  for (const definition of DEFAULT_WORKFLOW_DEFINITIONS) {
    const exists = await prisma.workflowDefinition.findUnique({
      where: { key: definition.key },
      select: { id: true },
    });
    if (exists) continue;
    await prisma.workflowDefinition.create({
      data: {
        key: definition.key,
        name: definition.name,
        moduleId: sopModule.id,
        stages: { create: definition.stages.map((stage) => ({ ...stage })) },
      },
    });
  }
  console.log(`Workflow definitions: ${DEFAULT_WORKFLOW_DEFINITIONS.map((d) => d.key).join(', ')}`);

  // Existing holidays are kept as they are: the DSS Manager may have renamed or added some.
  let holidaysAdded = 0;
  for (const holiday of SRI_LANKA_HOLIDAYS) {
    const date = new Date(`${holiday.date}T00:00:00Z`);
    const exists = await prisma.holiday.findUnique({ where: { date }, select: { id: true } });
    if (!exists) {
      await prisma.holiday.create({ data: { date, name: holiday.name } });
      holidaysAdded++;
    }
  }
  console.log(
    `Holidays: ${holidaysAdded} added (${SRI_LANKA_HOLIDAYS.length} in the gazette list)`,
  );

  // N-19: team leads stay empty until a DSS Manager account exists.
  const manager = await prisma.user.findFirst({
    where: { isActive: true, roles: { some: { role: { key: ROLE_KEYS.DSS_MANAGER } } } },
    orderBy: { id: 'asc' },
  });
  if (manager) {
    const updated = await prisma.team.updateMany({
      where: { leadUserId: null },
      data: { leadUserId: manager.id },
    });
    console.log(`Team leads: ${updated.count} team(s) set to ${manager.email}`);
  } else {
    console.log('Team leads: left empty (no DSS Manager account yet)');
  }
}

try {
  await seed();
  console.log('Seed complete');
} catch (error) {
  console.error('Seed failed', error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}

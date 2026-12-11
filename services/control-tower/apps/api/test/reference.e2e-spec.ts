import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import { createTestApp, prismaOf, signIn } from './helpers.js';

type Agent = Awaited<ReturnType<typeof signIn>>;

/**
 * Step 3 "done when" (Decision Log section 11): six warehouses, a client linked to
 * two warehouses, a holiday added, and the next due date calculated correctly.
 * Also the client scope (D5, A-29), the Site Head change, team leads and settings.
 */
describe('Reference data (e2e)', () => {
  let app: INestApplication<App>;
  let admin: Agent;
  let warehouseIds: Record<string, number>;

  beforeAll(async () => {
    app = await createTestApp();
    const warehouses = await prismaOf(app).warehouse.findMany({ select: { id: true, code: true } });
    warehouseIds = Object.fromEntries(warehouses.map((w) => [w.code, w.id]));
    admin = await signIn(app, 'dss.manager@example.com');
  });

  afterAll(async () => {
    await app.close();
  });

  it('done when: six warehouses, a client on two warehouses, a holiday, and a correct due date', async () => {
    const warehouses = await admin.get('/api/warehouses').expect(200);
    expect(warehouses.body).toHaveLength(6);

    const created = await admin
      .post('/api/clients', {
        code: 'tst',
        name: 'Test Client (made-up)',
        warehouseIds: [warehouseIds.WH03, warehouseIds.WH04],
      })
      .expect(201);
    expect(created.body.code).toBe('TST');
    expect(created.body.warehouses.map((w: { code: string }) => w.code)).toEqual(['WH03', 'WH04']);

    // Monday 3 January 2028 becomes a holiday, so Friday 15:00 + 1 day moves to Tuesday 15:00.
    const holiday = await admin
      .post('/api/holidays', { date: '2028-01-03', name: 'Test holiday (made-up)' })
      .expect(201);
    await admin.post('/api/holidays', { date: '2028-01-03', name: 'Again' }).expect(409);

    const due = await admin
      .get('/api/calendar/due?from=2027-12-31T15:00:00%2B05:30&days=1')
      .expect(200);
    expect(due.body.dueAt).toBe(new Date('2028-01-04T15:00:00+05:30').toISOString());

    await admin.delete(`/api/holidays/${holiday.body.id}`).expect(204);
    const after = await admin
      .get('/api/calendar/due?from=2027-12-31T15:00:00%2B05:30&days=1')
      .expect(200);
    expect(after.body.dueAt).toBe(new Date('2028-01-03T15:00:00+05:30').toISOString());
  });

  it('loads the gazette holidays and refuses to remove a past one', async () => {
    const list = await admin.get('/api/holidays?year=2027').expect(200);
    expect(list.body).toHaveLength(25);
    const past = (await admin.get('/api/holidays?year=2026').expect(200)).body[0];
    expect(past.date).toBe('2026-01-03');
    await admin.delete(`/api/holidays/${past.id}`).expect(400);
  });

  it('changes client links: removing a warehouse switches the link off', async () => {
    const tst = (await admin.get('/api/clients?search=TST').expect(200)).body.items[0];
    const changed = await admin
      .put(`/api/clients/${tst.id}/warehouses`, { warehouseIds: [warehouseIds.WH04] })
      .expect(200);
    expect(changed.body.warehouses.map((w: { code: string }) => w.code)).toEqual(['WH04']);
    const link = await prismaOf(app).clientWarehouse.findUnique({
      where: { clientId_warehouseId: { clientId: tst.id, warehouseId: warehouseIds.WH03 } },
    });
    expect(link?.isActive).toBe(false);
    await admin.post('/api/clients', { code: 'TST', name: 'Duplicate' }).expect(409);
    await admin.post('/api/clients', { code: 'GENERAL', name: 'Reserved' }).expect(400);
  });

  describe('client scope (D5, A-29)', () => {
    it('an MBD member sees only the clients they own', async () => {
      const mbd = await signIn(app, 'mbd.member@example.com');
      const list = await mbd.get('/api/clients?pageSize=100').expect(200);
      expect(list.body.items.map((c: { code: string }) => c.code)).toEqual([
        'SCA',
        'SCB',
        'SCC',
        'SCD',
        'SCE',
        'SCF',
      ]);
      const other = (await admin.get('/api/clients?search=SCG').expect(200)).body.items[0];
      await mbd.get(`/api/clients/${other.id}`).expect(404);
      await mbd.post('/api/clients', { code: 'NOPE', name: 'Not allowed' }).expect(403);
    });

    it('an MBD team manager sees the clients owned by the MBD team', async () => {
      const manager = await signIn(app, 'mbd.manager@example.com');
      const list = await manager.get('/api/clients?pageSize=100').expect(200);
      expect(list.body.total).toBe(6);
    });

    it('an OPS supervisor sees only clients of their warehouse', async () => {
      const ops = await signIn(app, 'ops.supervisor@example.com');
      const list = await ops.get('/api/clients?pageSize=100').expect(200);
      expect(list.body.items.map((c: { code: string }) => c.code)).toEqual(['SCA', 'SCG']);
    });

    it('a DSS member sees every client but cannot change reference data', async () => {
      const member = await signIn(app, 'dss.member1@example.com');
      const list = await member.get('/api/clients?pageSize=100').expect(200);
      expect(list.body.total).toBe(13);
      await member.patch(`/api/warehouses/${warehouseIds.WH01}`, { name: 'No' }).expect(403);
      await member.post('/api/holidays', { date: '2028-02-01', name: 'No' }).expect(403);
      await member.get('/api/settings').expect(403);
      const rule = await member.get('/api/settings/password-rule').expect(200);
      expect(rule.body).toEqual({ minLength: 12 });
      const people = await member.get('/api/people?roleKey=MBD_MEMBER').expect(200);
      expect(people.body.map((p: { email: string }) => p.email)).toEqual([
        'mbd.member@example.com',
      ]);
    });
  });

  it('changes the MBD owner and checks the new owner holds the MBD role', async () => {
    const people = (await admin.get('/api/people').expect(200)).body as {
      id: number;
      email: string;
    }[];
    const reviewer = people.find((p) => p.email === 'reviewer@example.com')!;
    const mbd = people.find((p) => p.email === 'mbd.member@example.com')!;
    const scg = (await admin.get('/api/clients?search=SCG').expect(200)).body.items[0];

    await admin.patch(`/api/clients/${scg.id}`, { mbdOwnerUserId: reviewer.id }).expect(400);
    const changed = await admin
      .patch(`/api/clients/${scg.id}`, { mbdOwnerUserId: mbd.id })
      .expect(200);
    expect(changed.body.mbdOwner.id).toBe(mbd.id);
    await admin.patch(`/api/clients/${scg.id}`, { mbdOwnerUserId: null }).expect(200);

    const audit = await prismaOf(app).auditLog.findFirst({
      where: { action: 'CLIENT_MBD_OWNER_CHANGED', entityId: String(scg.id) },
    });
    expect(audit).not.toBeNull();
  });

  it('changes the Site Head with a reason, and audits it', async () => {
    const people = (await admin.get('/api/people?teamKey=OPS').expect(200)).body as {
      id: number;
      email: string;
    }[];
    const supervisor = people.find((p) => p.email === 'ops.supervisor@example.com')!;
    const head = people.find((p) => p.email === 'sitehead.wh01@example.com')!;
    const url = `/api/warehouses/${warehouseIds.WH01}/site-head`;

    await admin.put(url, { siteHeadUserId: supervisor.id }).expect(400);
    const changed = await admin
      .put(url, { siteHeadUserId: supervisor.id, reason: 'Site Head on leave (test)' })
      .expect(200);
    expect(changed.body.siteHead.id).toBe(supervisor.id);
    await admin.put(url, { siteHeadUserId: head.id, reason: 'Back from leave (test)' }).expect(200);

    const rows = await prismaOf(app).auditLog.findMany({
      where: { action: 'WAREHOUSE_SITE_HEAD_CHANGED', entityId: String(warehouseIds.WH01) },
    });
    expect(rows).toHaveLength(2);
    expect(rows[0].afterValue).toMatchObject({ reason: 'Site Head on leave (test)' });
  });

  // Other test files expect the six starting warehouses, so a new one is not kept here.
  it('edits a warehouse and checks new warehouse codes', async () => {
    const renamed = await admin
      .patch(`/api/warehouses/${warehouseIds.WH06}`, { name: 'Warehouse 6 (renamed)' })
      .expect(200);
    expect(renamed.body.name).toBe('Warehouse 6 (renamed)');
    await admin.patch(`/api/warehouses/${warehouseIds.WH06}`, { name: 'Warehouse 6' }).expect(200);
    await admin.post('/api/warehouses', { code: 'WH01', name: 'Duplicate' }).expect(409);
    await admin.post('/api/warehouses', { code: '7', name: 'Bad code' }).expect(400);
  });

  it('sets a team lead', async () => {
    const people = (await admin.get('/api/people').expect(200)).body as {
      id: number;
      email: string;
    }[];
    const manager = people.find((p) => p.email === 'mbd.manager@example.com')!;
    const dssManager = people.find((p) => p.email === 'dss.manager@example.com')!;
    const team = await admin.patch('/api/teams/MBD', { leadUserId: manager.id }).expect(200);
    expect(team.body.lead.id).toBe(manager.id);
    await admin.patch('/api/teams/MBD', { leadUserId: dssManager.id }).expect(200);
    await admin.patch('/api/teams/NOPE', { leadUserId: manager.id }).expect(404);
  });

  it('changes a setting within its limits, and audits it', async () => {
    const list = await admin.get('/api/settings').expect(200);
    const setting = list.body.find((s: { key: string }) => s.key === 'auth.resetRequestsPerHour');
    expect(setting).toMatchObject({ value: 3, min: 1, max: 20 });

    await admin.patch('/api/settings/auth.resetRequestsPerHour', { value: 0 }).expect(400);
    await admin.patch('/api/settings/not.a.setting', { value: 1 }).expect(404);
    const changed = await admin
      .patch('/api/settings/auth.resetRequestsPerHour', { value: 5 })
      .expect(200);
    expect(changed.body.value).toBe(5);
    await admin.patch('/api/settings/auth.resetRequestsPerHour', { value: 3 }).expect(200);

    const audit = await prismaOf(app).auditLog.count({
      where: { action: 'SETTING_CHANGED', entityId: 'auth.resetRequestsPerHour' },
    });
    expect(audit).toBe(2);
  });
});

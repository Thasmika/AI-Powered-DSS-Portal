import type { INestApplication } from '@nestjs/common';
import { hashPassword } from '@dss/server';
import type { App } from 'supertest/types.js';
import { createTestApp, prismaOf, signIn, testPassword } from './helpers.js';

/**
 * Step 2 "done when" checks for access (guide section 14): scope, permissions,
 * the privileged-account rule, disabling, links and report access.
 * Runs against the rebuilt test database (see global-setup.ts).
 */
describe('Users, scope and report access (e2e)', () => {
  let app: INestApplication<App>;
  let admin: Awaited<ReturnType<typeof signIn>>;
  /** Signed in again after the disable test; reused because sign-ins are limited to 10 a minute. */
  let opsSupervisor: Awaited<ReturnType<typeof signIn>>;
  let ids: Record<string, number>;
  let warehouseIds: Record<string, number>;

  beforeAll(async () => {
    app = await createTestApp();
    const db = prismaOf(app);
    const users = await db.user.findMany({ select: { id: true, email: true } });
    ids = Object.fromEntries(users.map((u) => [u.email.split('@')[0], u.id]));
    const warehouses = await db.warehouse.findMany({ select: { id: true, code: true } });
    warehouseIds = Object.fromEntries(warehouses.map((w) => [w.code, w.id]));
    admin = await signIn(app, 'dss.manager@example.com');
  });

  afterAll(async () => {
    await app.close();
  });

  describe('warehouse scope', () => {
    it('an OPS supervisor sees only WH01, and another warehouse is 404', async () => {
      const ops = await signIn(app, 'ops.supervisor@example.com');
      const list = await ops.get('/api/warehouses').expect(200);
      expect(list.body.map((w: { code: string }) => w.code)).toEqual(['WH01']);
      await ops.get(`/api/warehouses/${warehouseIds.WH01}`).expect(200);
      await ops.get(`/api/warehouses/${warehouseIds.WH02}`).expect(404);
      await ops.get('/api/users').expect(403);
    });

    it('a Site Head sees the warehouses they head', async () => {
      const head = await signIn(app, 'sitehead.wh02@example.com');
      const list = await head.get('/api/warehouses').expect(200);
      expect(list.body.map((w: { code: string }) => w.code)).toEqual(['WH02', 'WH03']);
    });

    it('a DSS member sees every warehouse but cannot manage users', async () => {
      const member = await signIn(app, 'dss.member1@example.com');
      const list = await member.get('/api/warehouses').expect(200);
      expect(list.body).toHaveLength(6);
      await member.get('/api/users').expect(403);
      await member.get('/api/teams').expect(200);
    });
  });

  describe('user list and create', () => {
    it('lists with search, filters and paging', async () => {
      const all = await admin.get('/api/users?pageSize=4&sort=email').expect(200);
      const total = await prismaOf(app).user.count();
      expect(total).toBeGreaterThanOrEqual(10);
      expect(all.body).toMatchObject({ total, page: 1, pageSize: 4 });
      expect(all.body.items).toHaveLength(4);

      const ops = await admin.get('/api/users?teamKey=OPS').expect(200);
      expect(ops.body.items.every((u: { team: { key: string } }) => u.team.key === 'OPS')).toBe(
        true,
      );

      const search = await admin.get('/api/users?search=sitehead').expect(200);
      expect(search.body.total).toBe(2);

      await admin.get('/api/users?pageSize=1000').expect(400);
    });

    it('creates a user, queues the invite and refuses a duplicate e-mail', async () => {
      const created = await admin
        .post('/api/users', {
          email: 'New.Ops@Example.com',
          fullName: 'New OPS Person',
          teamKey: 'OPS',
          roleKeys: ['OPS_MEMBER'],
          warehouseIds: [warehouseIds.WH04],
        })
        .expect(201);
      expect(created.body).toMatchObject({
        email: 'new.ops@example.com',
        status: 'INVITED',
        allWarehouses: false,
        warehouses: [{ code: 'WH04' }],
      });
      ids['new.ops'] = created.body.id;

      const job = await prismaOf(app).job.findFirst({
        where: { type: 'auth.send-password-link' },
        orderBy: { id: 'desc' },
      });
      expect(job?.payload).toEqual({
        userId: created.body.id,
        purpose: 'INVITE',
        requestedById: ids['dss.manager'],
      });

      await admin
        .post('/api/users', {
          email: 'NEW.OPS@example.com',
          fullName: 'Again',
          teamKey: 'OPS',
          roleKeys: ['OPS_MEMBER'],
        })
        .expect(409);
    });

    it('resends an invite only before a password is set', async () => {
      await admin.post(`/api/users/${ids['new.ops']}/resend-invite`).expect(202);
      await admin.post(`/api/users/${ids['ops.supervisor']}/resend-invite`).expect(409);
      await admin.post(`/api/users/${ids['ops.supervisor']}/send-reset`).expect(202);
      await admin.post(`/api/users/${ids['new.ops']}/send-reset`).expect(409);
    });
  });

  describe('privileged accounts', () => {
    let managerOnly: Awaited<ReturnType<typeof signIn>>;

    beforeAll(async () => {
      // A DSS Manager without ADMIN, given a password directly for the test.
      const created = await admin
        .post('/api/users', {
          email: 'manager.only@example.com',
          fullName: 'Manager Without Admin',
          teamKey: 'DSS',
          roleKeys: ['DSS_MANAGER'],
        })
        .expect(201);
      await prismaOf(app).user.update({
        where: { id: created.body.id },
        data: { passwordHash: await hashPassword(testPassword()) },
      });
      ids['manager.only'] = created.body.id;
      managerOnly = await signIn(app, 'manager.only@example.com');
    });

    it('a DSS Manager without ADMIN manages ordinary accounts', async () => {
      const updated = await managerOnly
        .patch(`/api/users/${ids['new.ops']}`, { fullName: 'New OPS Person Renamed' })
        .expect(200);
      expect(updated.body.fullName).toBe('New OPS Person Renamed');
    });

    it('a DSS Manager without ADMIN edits the workflows and the SLA settings only', async () => {
      await managerOnly.get('/api/workflow-definitions').expect(200);
      const settings = (await managerOnly.get('/api/settings').expect(200)).body as {
        key: string;
        group: string;
        value: number;
      }[];
      expect(settings.length).toBeGreaterThan(0);
      expect(settings.every((s) => s.group === 'SLA')).toBe(true);
      const dueSoon = settings.find((s) => s.key === 'sla.dueSoonDays')!;
      await managerOnly
        .patch('/api/settings/sla.dueSoonDays', { value: dueSoon.value })
        .expect(200);
      await managerOnly.patch('/api/settings/auth.resetRequestsPerHour', { value: 3 }).expect(403);
    });

    it('but cannot give privileged roles or change privileged accounts', async () => {
      await managerOnly
        .patch(`/api/users/${ids['new.ops']}`, { roleKeys: ['OPS_MEMBER', 'DSS_MANAGER'] })
        .expect(403);
      await managerOnly
        .post('/api/users', {
          email: 'sneaky@example.com',
          fullName: 'Sneaky',
          teamKey: 'DSS',
          roleKeys: ['ADMIN'],
        })
        .expect(403);
      await managerOnly.patch(`/api/users/${ids['dss.manager']}`, { isActive: false }).expect(403);
      await managerOnly.post(`/api/users/${ids['dss.manager']}/send-reset`).expect(403);
      await managerOnly.post(`/api/users/${ids['dss.manager']}/end-sessions`).expect(403);
    });

    it('nobody can disable themselves or remove their own ADMIN role', async () => {
      await admin.patch(`/api/users/${ids['dss.manager']}`, { isActive: false }).expect(400);
      await admin
        .patch(`/api/users/${ids['dss.manager']}`, { roleKeys: ['DSS_MANAGER'] })
        .expect(400);
    });
  });

  describe('disable and sessions', () => {
    it('disabling ends the sessions at once, and enabling allows sign-in again', async () => {
      const ops = await signIn(app, 'ops.supervisor@example.com');
      await ops.get('/api/auth/me').expect(200);

      const disabled = await admin
        .patch(`/api/users/${ids['ops.supervisor']}`, { isActive: false })
        .expect(200);
      expect(disabled.body).toMatchObject({ status: 'DISABLED', openSessions: 0 });
      await ops.get('/api/auth/me').expect(401);

      await admin.patch(`/api/users/${ids['ops.supervisor']}`, { isActive: true }).expect(200);
      opsSupervisor = await signIn(app, 'ops.supervisor@example.com');
    });

    it('ends all sessions on request', async () => {
      const reviewer = await signIn(app, 'reviewer@example.com');
      const result = await admin.post(`/api/users/${ids.reviewer}/end-sessions`).expect(200);
      expect(result.body.ended).toBeGreaterThanOrEqual(1);
      await reviewer.get('/api/auth/me').expect(401);
    });

    it('changes warehouses and audits the change', async () => {
      await admin
        .patch(`/api/users/${ids['ops.nowarehouse']}`, { warehouseIds: [warehouseIds.WH05] })
        .expect(200);
      const ops = await signIn(app, 'ops.nowarehouse@example.com');
      const list = await ops.get('/api/warehouses').expect(200);
      expect(list.body.map((w: { code: string }) => w.code)).toEqual(['WH05']);

      const audit = await prismaOf(app).auditLog.findFirst({
        where: { action: 'USER_WAREHOUSES_CHANGED', entityId: String(ids['ops.nowarehouse']) },
      });
      expect(audit?.afterValue).toEqual({ warehouses: ['WH05'] });
    });
  });

  describe('report access', () => {
    it('gives, removes and returns a report to default', async () => {
      const url = `/api/users/${ids['ops.supervisor']}/report-grants`;
      const rows = await admin.get(url).expect(200);
      expect(rows.body).toHaveLength(17);
      const auditRow = rows.body.find((r: { key: string }) => r.key === 'audit');
      expect(auditRow).toMatchObject({ byDefault: false, override: null, effective: false });

      await admin.put(`${url}/audit`, { effect: 'GRANT', reason: 'Test' }).expect(200);
      await admin.put(`${url}/register`, { effect: 'REVOKE' }).expect(200);
      // The rights are worked out on every request, so the open session sees the change at once.
      let me = await opsSupervisor.get('/api/auth/me').expect(200);
      expect(me.body.reports).toContain('audit');
      expect(me.body.reports).not.toContain('register');

      await admin.put(`${url}/audit`, { effect: 'DEFAULT' }).expect(200);
      await admin.put(`${url}/register`, { effect: 'DEFAULT' }).expect(200);
      me = await opsSupervisor.get('/api/auth/me').expect(200);
      expect(me.body.reports).not.toContain('audit');
      expect(me.body.reports).toContain('register');

      await admin.put(`${url}/no-such-report`, { effect: 'GRANT' }).expect(404);
    });
  });
});

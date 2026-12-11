import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import { createTestApp, prismaOf, signIn } from './helpers.js';

type Agent = Awaited<ReturnType<typeof signIn>>;

/**
 * The module registry (PLT-02): the administrator renames, orders and switches modules on or
 * off, every change is audited, and a switched-off module's routes answer 404.
 */
describe('Modules (e2e)', () => {
  let app: INestApplication<App>;
  let admin: Agent;
  let member: Agent;

  beforeAll(async () => {
    app = await createTestApp();
    admin = await signIn(app, 'dss.manager@example.com');
    member = await signIn(app, 'dss.member1@example.com');
  });

  afterAll(async () => {
    await prismaOf(app).module.update({
      where: { key: 'sop' },
      data: { name: 'SOP Workflow Management', isEnabled: true, sortOrder: 1 },
    });
    await app.close();
  });

  it('lists every module for the administrator only', async () => {
    const list = await admin.get('/api/modules/admin').expect(200);
    const sop = list.body.find((m: { key: string }) => m.key === 'sop');
    expect(sop).toMatchObject({ name: 'SOP Workflow Management', isEnabled: true });
    expect(typeof sop.openItems).toBe('number');

    await member.get('/api/modules/admin').expect(403);
    await member.patch('/api/modules/sop', { name: 'Nope' }).expect(403);
  });

  it('renames a module and audits the change', async () => {
    await admin.patch('/api/modules/sop', {}).expect(400);
    await admin.patch('/api/modules/sop', { name: 'x' }).expect(400);
    await admin.patch('/api/modules/nothing', { name: 'Nothing here' }).expect(404);

    const saved = await admin
      .patch('/api/modules/sop', { name: 'SOP Management', description: '  ' })
      .expect(200);
    expect(saved.body).toMatchObject({ name: 'SOP Management', description: null });

    const me = await admin.get('/api/auth/me').expect(200);
    expect(me.body.modules).toContainEqual({ key: 'sop', name: 'SOP Management' });

    const audit = await prismaOf(app).auditLog.findFirst({
      where: { action: 'MODULE_UPDATED', entityId: 'sop' },
      orderBy: { id: 'desc' },
    });
    expect(audit?.afterValue).toMatchObject({ name: 'SOP Management', description: null });
  });

  it('a switched-off module disappears and its routes answer 404', async () => {
    await member.get('/api/sops').expect(200);
    await admin.patch('/api/modules/sop', { isEnabled: false }).expect(200);

    const me = await member.get('/api/auth/me').expect(200);
    expect(me.body.modules.map((m: { key: string }) => m.key)).not.toContain('sop');
    const refused = await member.get('/api/sops').expect(404);
    expect(refused.body.message).toBe('This module is switched off');
    await member.get('/api/dashboard/sop').expect(404);
    await admin.get('/api/imports').expect(404);
    await admin.get('/api/retention/purges').expect(404);

    const tasks = await member.get('/api/tasks/my').expect(200);
    expect(tasks.body.tasks).toEqual([]);
    await member.get('/api/dashboard/home').expect(200);
    await admin.get('/api/modules/admin').expect(200);

    await admin.patch('/api/modules/sop', { isEnabled: true }).expect(200);
    await member.get('/api/sops').expect(200);
  });
});

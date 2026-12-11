import type { INestApplication } from '@nestjs/common';
import { createToken, hashToken } from '@dss/server';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp, prismaOf, signIn, testPassword } from './helpers.js';

/**
 * The Step 2 "done when" list (guide section 2.1), proved in order against the
 * test database. Sign-ins stay at 10 or fewer, the per-minute limit for one address.
 */
describe('Step 2 done-when proof (e2e)', () => {
  let app: INestApplication<App>;
  let admin: Awaited<ReturnType<typeof signIn>>;
  let adminId: number;
  let personId: number;
  let person: Awaited<ReturnType<typeof signIn>>;
  const email = 'proof.person@example.com';

  beforeAll(async () => {
    app = await createTestApp();
    admin = await signIn(app, 'dss.manager@example.com');
    adminId = (
      await prismaOf(app).user.findUniqueOrThrow({ where: { email: 'dss.manager@example.com' } })
    ).id;
  });

  afterAll(async () => {
    await app.close();
  });

  const login = (password: string) =>
    request(app.getHttpServer())
      .post('/api/auth/login')
      .set('X-DSS-Request', '1')
      .send({ email, password });

  it('1. an administrator creates a user and the invite is queued', async () => {
    const db = prismaOf(app);
    const wh01 = await db.warehouse.findUniqueOrThrow({ where: { code: 'WH01' } });
    const response = await admin
      .post('/api/users', {
        email,
        fullName: 'Proof Person',
        teamKey: 'OPS',
        roleKeys: ['OPS_MEMBER'],
        warehouseIds: [wh01.id],
      })
      .expect(201);
    personId = response.body.id;
    expect(response.body.status).toBe('INVITED');

    const jobs = await db.job.findMany({ where: { type: 'auth.send-password-link' } });
    expect(jobs.some((job) => (job.payload as { userId: number }).userId === personId)).toBe(true);
  });

  it('2 and 3. the link sets a password once, and the person signs in', async () => {
    // The worker creates the code like this when it sends the e-mail (apps/worker password-links.ts).
    const token = createToken();
    await prismaOf(app).passwordToken.create({
      data: {
        tokenHash: hashToken(token),
        userId: personId,
        purpose: 'INVITE',
        expiresAt: new Date(Date.now() + 3_600_000),
        createdById: adminId,
      },
    });
    const server = request(app.getHttpServer());

    const check = await server
      .post('/api/auth/check-link')
      .set('X-DSS-Request', '1')
      .send({ token })
      .expect(200);
    expect(check.body).toMatchObject({ valid: true, purpose: 'INVITE' });

    await server
      .post('/api/auth/set-password')
      .set('X-DSS-Request', '1')
      .send({ token, password: testPassword() })
      .expect(204);
    await server
      .post('/api/auth/set-password')
      .set('X-DSS-Request', '1')
      .send({ token, password: testPassword() })
      .expect(400);

    person = await signIn(app, email);
    const me = await person.get('/api/auth/me').expect(200);
    expect(me.body.warehouses.map((w: { code: string }) => w.code)).toEqual(['WH01']);
  });

  it('7. a report given to one person changes their effective rights', async () => {
    const rows = (await admin.get(`/api/users/${personId}/report-grants`).expect(200)).body as {
      key: string;
      byDefault: boolean;
    }[];
    const report = rows.find((row) => !row.byDefault)!;

    await admin
      .put(`/api/users/${personId}/report-grants/${report.key}`, {
        effect: 'GRANT',
        reason: 'Proof test',
      })
      .expect(200);
    expect((await person.get('/api/auth/me')).body.reports).toContain(report.key);

    await admin
      .put(`/api/users/${personId}/report-grants/${report.key}`, { effect: 'DEFAULT' })
      .expect(200);
    expect((await person.get('/api/auth/me')).body.reports).not.toContain(report.key);
  });

  it('5a. five wrong passwords lock the account for 15 minutes', async () => {
    for (let attempt = 1; attempt <= 5; attempt++) {
      await login('wrong-password-123').expect(401);
    }
    // Locked: even the right password is refused, with the same message.
    const locked = await login(testPassword()).expect(401);
    expect(locked.body.message).toMatch(/Invalid e-mail or password/);

    const user = await prismaOf(app).user.findUniqueOrThrow({ where: { id: personId } });
    const minutes = (user.lockedUntil!.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15);

    // When the lock time has passed, the right password works again.
    await prismaOf(app).user.update({
      where: { id: personId },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    person = await signIn(app, email);
  });

  it('5b. a session ends after 8 idle hours, and after 24 hours in any case', async () => {
    const db = prismaOf(app);
    const latestSession = (userId: number) =>
      db.session.findFirstOrThrow({ where: { userId, endedAt: null }, orderBy: { id: 'desc' } });
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

    // The session from the end of the lock test.
    const session = await latestSession(personId);

    await db.session.update({ where: { id: session.id }, data: { lastSeenAt: ago(8 * 60 - 1) } });
    await person.get('/api/auth/me').expect(200);

    await db.session.update({ where: { id: session.id }, data: { lastSeenAt: ago(8 * 60 + 1) } });
    await person.get('/api/auth/me').expect(401);
    expect((await db.session.findUniqueOrThrow({ where: { id: session.id } })).endReason).toBe(
      'IDLE',
    );

    // The absolute limit: the administrator's session, active a moment ago but past its end time.
    const adminSession = await latestSession(adminId);
    await db.session.update({
      where: { id: adminSession.id },
      data: { createdAt: ago(24 * 60 + 1), lastSeenAt: new Date(), expiresAt: ago(1) },
    });
    await admin.get('/api/auth/me').expect(401);
    expect((await db.session.findUniqueOrThrow({ where: { id: adminSession.id } })).endReason).toBe(
      'EXPIRED',
    );
  });

  it('6. every API address except the public ones refuses a request with no session', async () => {
    const PUBLIC = new Set([
      'GET /api/health',
      'GET /api/health/db',
      'POST /api/auth/login',
      'POST /api/auth/check-link',
      'POST /api/auth/set-password',
      'POST /api/auth/forgot-password',
    ]);
    const routes = listRoutes(app);
    expect(routes.length).toBeGreaterThan(20);
    for (const publicRoute of PUBLIC) expect(routes).toContain(publicRoute);

    const server = request(app.getHttpServer());
    const failures: string[] = [];
    for (const route of routes.filter((r) => !PUBLIC.has(r))) {
      const [method, path] = route.split(' ');
      const url = path.replace(/:[A-Za-z]+/g, '1');
      const call = server[method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete'](url);
      const response = await call.set('X-DSS-Request', '1').send({});
      if (response.status !== 401) failures.push(`${route} answered ${response.status}`);
    }
    expect(failures).toEqual([]);
  });

  it('8. sign-ins, failures, locks, user and grant changes are audited, and audit rows cannot change', async () => {
    const db = prismaOf(app);
    const rows = await db.auditLog.findMany({
      where: { entityType: 'User', entityId: { in: [String(personId), email] } },
      select: { id: true, action: true },
    });
    const actions = new Set(rows.map((row) => row.action));
    for (const action of [
      'USER_CREATED',
      'AUTH_PASSWORD_SET',
      'AUTH_LOGIN_SUCCESS',
      'AUTH_LOGIN_FAILED',
      'AUTH_ACCOUNT_LOCKED',
      'REPORT_GRANT_CHANGED',
    ]) {
      expect(actions, action).toContain(action);
    }

    const id = rows[0].id;
    await expect(
      db.$executeRawUnsafe('UPDATE audit_logs SET action = ? WHERE id = ?', 'CHANGED', id),
    ).rejects.toThrow(/append-only/);
    await expect(db.$executeRawUnsafe('DELETE FROM audit_logs WHERE id = ?', id)).rejects.toThrow(
      /append-only/,
    );
  });
});

/** Every route the API serves, as "METHOD /path", read from the Express router. */
function listRoutes(app: INestApplication): string[] {
  const express = app.getHttpAdapter().getInstance() as {
    router?: { stack: Layer[] };
    _router?: { stack: Layer[] };
  };
  const stack = (express.router ?? express._router)?.stack ?? [];
  const routes = new Set<string>();
  for (const layer of stack) {
    if (!layer.route) continue;
    for (const [method, enabled] of Object.entries(layer.route.methods)) {
      if (enabled && method !== '_all') routes.add(`${method.toUpperCase()} ${layer.route.path}`);
    }
  }
  return [...routes].sort();
}

interface Layer {
  route?: { path: string; methods: Record<string, boolean> };
}

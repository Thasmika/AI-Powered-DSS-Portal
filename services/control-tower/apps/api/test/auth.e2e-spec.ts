import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { FORGOT_PASSWORD_MESSAGE } from '@dss/shared';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';

/** Checks that need no test data. Full sign-in tests use the test database (Step 2 Part 4). */
describe('API security basics (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('health is public and has security headers', async () => {
    const response = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toBeDefined();
  });

  it('refuses /api/auth/me without a session', async () => {
    await request(app.getHttpServer()).get('/api/auth/me').expect(401);
  });

  it('refuses a made-up session cookie', async () => {
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', 'dss_session=not-a-real-session')
      .expect(401);
  });

  it('refuses a change request without the X-DSS-Request header', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'x' })
      .expect(403);
  });

  it('rejects a badly formed sign-in body with 400', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('X-DSS-Request', '1')
      .send({ email: 'not-an-email' })
      .expect(400);
  });

  it('reports a made-up link as not valid', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/auth/check-link')
      .set('X-DSS-Request', '1')
      .send({ token: 'a'.repeat(43) })
      .expect(200);
    expect(response.body).toEqual({ valid: false });
  });

  it('gives the same forgot-password answer for an unknown e-mail', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/auth/forgot-password')
      .set('X-DSS-Request', '1')
      .send({ email: 'nobody-here@example.com' })
      .expect(202);
    expect(response.body.message).toBe(FORGOT_PASSWORD_MESSAGE);
  });

  it('needs a session to change a password', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/change-password')
      .set('X-DSS-Request', '1')
      .send({ currentPassword: 'a', newPassword: 'b' })
      .expect(401);
  });

  it('removed the Hello World starter', async () => {
    await request(app.getHttpServer()).get('/api').expect(404);
  });
});

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { readDotEnv } from './test-database.js';

export async function createTestApp(): Promise<INestApplication<App>> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  configureApp(app);
  await app.init();
  return app;
}

export function prismaOf(app: INestApplication) {
  return app.get(PrismaService).client;
}

/** Removes the notices and notice e-mail jobs about these SOPs (Step 8). */
export async function cleanNotices(db: ReturnType<typeof prismaOf>, sopIds: number[]) {
  const links = new Set(sopIds.map((id) => `/sops/${id}`));
  await db.notification.deleteMany({ where: { link: { in: [...links] } } });
  const jobs = await db.job.findMany({ where: { type: 'notifications.email' } });
  await db.job.deleteMany({
    where: {
      id: {
        in: jobs.filter((j) => links.has((j.payload as { link: string }).link)).map((j) => j.id),
      },
    },
  });
}

/** The password of every made-up test user (pnpm setup:dev-users). */
export function testPassword(): string {
  const password = readDotEnv().DEV_SEED_PASSWORD;
  if (!password) throw new Error('DEV_SEED_PASSWORD is missing from .env');
  return password;
}

/** Signs in and returns a client that keeps the session cookie and sends the CSRF header. */
export async function signIn(app: INestApplication<App>, email: string, password = testPassword()) {
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/api/auth/login')
    .set('X-DSS-Request', '1')
    .send({ email, password })
    .expect(200);
  return {
    get: (url: string) => agent.get(url),
    post: (url: string, body?: object) => agent.post(url).set('X-DSS-Request', '1').send(body),
    patch: (url: string, body: object) => agent.patch(url).set('X-DSS-Request', '1').send(body),
    put: (url: string, body: object) => agent.put(url).set('X-DSS-Request', '1').send(body),
    delete: (url: string) => agent.delete(url).set('X-DSS-Request', '1'),
    /** A multipart upload: one file (in the "file" field unless named) plus text fields. */
    upload: (
      url: string,
      fields: Record<string, string>,
      file: Buffer,
      fileName: string,
      fileField = 'file',
    ) => {
      const req = agent.post(url).set('X-DSS-Request', '1');
      for (const [name, value] of Object.entries(fields)) req.field(name, value);
      return req.attach(fileField, file, fileName);
    },
  };
}

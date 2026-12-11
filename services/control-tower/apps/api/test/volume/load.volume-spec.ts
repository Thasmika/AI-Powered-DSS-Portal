import { writeFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import type { CurrentUser } from '@dss/shared';
import type { App } from 'supertest/types.js';
import { createTestApp, prismaOf, signIn } from '../helpers.js';
import { volumeResultsFile } from './volume-database.js';

/** BRS section 6: dashboard pages load in under 10 seconds for the full data set. */
const PAGE_LIMIT_MS = 10_000;
const ROUNDS = 3;
const USERS = [
  'dss.manager@example.com',
  'dss.member1@example.com',
  'dss.member2@example.com',
  'mbd.member@example.com',
  'mbd.manager@example.com',
  'sitehead.wh01@example.com',
  'sitehead.wh02@example.com',
  'ops.supervisor@example.com',
  'ops.nowarehouse@example.com',
  'reviewer@example.com',
];

type Agent = Awaited<ReturnType<typeof signIn>>;
interface Sample {
  user: string;
  page: string;
  status: number;
  ms: number;
}

/** The pages one person opens in a working session, in order. */
function pagesFor(me: CurrentUser): string[] {
  const pages = [
    '/api/dashboard/home',
    '/api/dashboard/home?period=year',
    '/api/tasks/my',
    '/api/reports',
  ];
  const warehouse = me.warehouses[0];
  if (me.permissions.includes('sops.view')) {
    pages.push(
      '/api/dashboard/sop',
      '/api/dashboard/sop?state=OVER_SLA',
      '/api/sops?pageSize=25&sort=code&order=asc&page=1',
    );
    if (warehouse) pages.push(`/api/dashboard/warehouses/${warehouse.id}`);
  }
  for (const key of ['register', 'oversla', 'coverage', 'aging', 'cycle', 'slacomp', 'firstpass']) {
    pages.push(`/api/reports/${key}`);
  }
  return pages;
}

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
  return { count: sorted.length, median: at(0.5), p95: at(0.95), max: sorted.at(-1) ?? 0 };
}

describe('volume and load (Step 10)', () => {
  let app: INestApplication<App>;
  const agents: { email: string; agent: Agent; me: CurrentUser }[] = [];

  beforeAll(async () => {
    app = await createTestApp();
    for (const email of USERS) {
      const agent = await signIn(app, email);
      const me = (await agent.get('/api/auth/me').expect(200)).body as CurrentUser;
      agents.push({ email, agent, me });
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  it('10 people working at once: every dashboard and report answers within 10 seconds', async () => {
    const db = prismaOf(app);
    const size = {
      warehouses: await db.warehouse.count(),
      clients: await db.client.count(),
      sops: await db.sop.count(),
      runningWorkflows: await db.workflow.count({ where: { status: 'IN_PROGRESS' } }),
      stageTasks: await db.stageTask.count(),
    };

    const samples: Sample[] = [];
    const started = Date.now();
    await Promise.all(
      agents.map(async ({ email, agent, me }) => {
        for (let round = 0; round < ROUNDS; round++) {
          for (const page of pagesFor(me)) {
            const t = performance.now();
            const res = await agent.get(page);
            samples.push({ user: email, page, status: res.status, ms: performance.now() - t });
          }
        }
      }),
    );
    const wallSeconds = (Date.now() - started) / 1000;

    const exportStart = performance.now();
    const exported = await agents[0].agent.get('/api/reports/register/export?format=xlsx');
    const exportMs = performance.now() - exportStart;

    const byPage = new Map<string, number[]>();
    for (const s of samples) {
      const key = s.page.replace(/\/warehouses\/\d+/, '/warehouses/:id');
      byPage.set(key, [...(byPage.get(key) ?? []), s.ms]);
    }
    const pages = Object.fromEntries(
      [...byPage].map(([page, values]) => {
        const s = stats(values);
        return [
          page,
          { ...s, median: Math.round(s.median), p95: Math.round(s.p95), max: Math.round(s.max) },
        ];
      }),
    );
    const all = stats(samples.map((s) => s.ms));
    const results = {
      ranAt: new Date().toISOString(),
      size,
      users: USERS.length,
      rounds: ROUNDS,
      requests: samples.length,
      wallSeconds: Math.round(wallSeconds * 10) / 10,
      overall: {
        median: Math.round(all.median),
        p95: Math.round(all.p95),
        max: Math.round(all.max),
      },
      registerExcelExport: { status: exported.status, ms: Math.round(exportMs) },
      pages,
    };
    writeFileSync(volumeResultsFile, JSON.stringify(results, null, 2));
    console.log(JSON.stringify(results, null, 2));

    expect(size.sops).toBeGreaterThanOrEqual(2900);
    expect(size.warehouses).toBe(12);
    expect(size.clients).toBe(500);
    expect(samples.filter((s) => s.status !== 200)).toEqual([]);
    expect(exported.status).toBe(200);
    expect(all.max).toBeLessThan(PAGE_LIMIT_MS);
  });
});

import { rm } from 'node:fs/promises';
import type { INestApplication } from '@nestjs/common';
import { generateWeeklyReport, LocalFileStore } from '@dss/server';
import {
  type HomeView,
  REPORT_COLUMNS,
  type ReportListItem,
  REPORTS,
  type ReportView,
  type SopDashboardView,
  type WarehouseDashboardView,
  type ClientDashboardView,
  type WeeklyArchiveItem,
  type WeeklyRecipientsView,
} from '@dss/shared';
import type { IncomingMessage } from 'node:http';
import type { App } from 'supertest/types.js';
import { cleanNotices, createTestApp, prismaOf, signIn } from './helpers.js';

type Agent = Awaited<ReturnType<typeof signIn>>;

const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
/** A week long gone, so the test never meets a real weekly report. */
const TEST_WEEK = '2001-01-01';

type Parser = Extract<
  Parameters<ReturnType<Agent['get']>['parse']>[0],
  (res: never, callback: never) => void
>;

const binary: Parser = (res, done) => {
  const stream = res as unknown as IncomingMessage;
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  stream.on('end', () => done(null, Buffer.concat(chunks)));
};

/**
 * Step 9 "done when" (build plan): the DSS Manager opens and exports all 17 reports; a user
 * without the right gets 403; exports contain only in-scope rows (A-16). Also the dashboards,
 * the drill-down, the weekly PDF and the audit viewer. Uses WH01-SCG (no MBD owner) and
 * WH04-SCD (owned by the MBD test member) and cleans up after itself. Five sign-ins.
 */
describe('Dashboards and reports (e2e)', () => {
  let app: INestApplication<App>;
  let manager: Agent;
  let owner: Agent;
  let mbd: Agent;
  let head: Agent;
  let reviewer: Agent;
  let headId: number;
  let wh01: number;
  let wh04: number;
  let scg: number;
  let scd: number;
  let near: { id: number; code: string };
  let far: { id: number; code: string };
  const db = () => prismaOf(app);

  const download = (agent: Agent, url: string) => agent.get(url).buffer(true).parse(binary);
  const csv = async (agent: Agent, key: string, query = '') =>
    (await agent.get(`/api/reports/${key}/export?format=csv${query}`).expect(200)).text;

  async function createSop(warehouseId: number, clientId: number) {
    const ownerId = (
      await db().user.findUniqueOrThrow({ where: { email: 'dss.member1@example.com' } })
    ).id;
    const body = (
      await manager
        .post('/api/sops', {
          warehouseId,
          ownerUserId: ownerId,
          level: 'CLIENT',
          clientId,
          title: 'Dispatch (made-up)',
        })
        .expect(201)
    ).body as { id: number; code: string };
    await owner.post(`/api/sops/${body.id}/workflow`, {}).expect(201);
    return { id: body.id, code: body.code };
  }

  beforeAll(async () => {
    app = await createTestApp();
    manager = await signIn(app, 'dss.manager@example.com');
    owner = await signIn(app, 'dss.member1@example.com');
    mbd = await signIn(app, 'mbd.member@example.com');
    head = await signIn(app, 'sitehead.wh01@example.com');
    reviewer = await signIn(app, 'reviewer@example.com');
    headId = (await db().user.findUniqueOrThrow({ where: { email: 'sitehead.wh01@example.com' } }))
      .id;
    wh01 = (await db().warehouse.findUniqueOrThrow({ where: { code: 'WH01' } })).id;
    wh04 = (await db().warehouse.findUniqueOrThrow({ where: { code: 'WH04' } })).id;
    scg = (await db().client.findUniqueOrThrow({ where: { code: 'SCG' } })).id;
    scd = (await db().client.findUniqueOrThrow({ where: { code: 'SCD' } })).id;

    near = await createSop(wh01, scg);
    far = await createSop(wh04, scd);

    // WH01-SCG finishes stage 1, then stage 2 is made 8 days overdue: past the escalation threshold.
    await owner
      .upload(`/api/sops/${near.id}/files`, { kind: 'SOP_DOCUMENT' }, PDF, 'Dispatch.pdf')
      .expect(201);
    const wf = (await owner.get(`/api/sops/${near.id}`).expect(200)).body.workflow as {
      id: number;
      rowVersion: number;
    };
    await owner
      .post(`/api/workflows/${wf.id}/actions`, {
        rowVersion: wf.rowVersion,
        type: 'COMPLETE',
        outcome: 'DRAFT_READY',
      })
      .expect(200);
    const task = await db().stageTask.findFirstOrThrow({
      where: { workflow: { sopId: near.id }, stageNo: 2 },
    });
    const day = 86_400_000;
    await db().stageTask.update({
      where: { id: task.id },
      data: {
        startedAt: new Date(Date.now() - 20 * day),
        dueAt: new Date(Date.now() - 12 * day),
      },
    });
  });

  afterAll(async () => {
    const d = db();
    const ids = [near?.id, far?.id].filter(Boolean);
    const inSops = { sopId: { in: ids } };
    await cleanNotices(d, ids);
    await d.userReportGrant.deleteMany({ where: { userId: headId } });
    const weekly = await d.weeklyReport.findMany({
      where: { weekEnding: new Date(`${TEST_WEEK}T00:00:00.000Z`) },
    });
    const store = app.get(LocalFileStore);
    for (const w of weekly) await rm(store.absolutePath(w.storageKey), { force: true });
    await d.weeklyReport.deleteMany({ where: { id: { in: weekly.map((w) => w.id) } } });
    const files = await d.storedFile.findMany({ where: inSops, select: { id: true } });
    const fileIds = new Set(files.map((f) => f.id));
    const jobs = await d.job.findMany({ where: { type: 'files.scan' } });
    await d.job.deleteMany({
      where: {
        id: {
          in: jobs
            .filter((j) => fileIds.has((j.payload as { fileId?: number }).fileId ?? 0))
            .map((j) => j.id),
        },
      },
    });
    await d.storedFile.deleteMany({ where: inSops });
    await d.stageEvent.deleteMany({ where: { workflow: inSops } });
    await d.stageInterval.deleteMany({ where: { stageTask: { workflow: inSops } } });
    await d.stageTask.deleteMany({ where: { workflow: inSops } });
    const workItems = await d.workflow.findMany({ where: inSops, select: { workItemId: true } });
    await d.workflow.deleteMany({ where: inSops });
    await d.workItem.deleteMany({ where: { id: { in: workItems.map((w) => w.workItemId) } } });
    await d.sopDraft.deleteMany({ where: { version: inSops } });
    await d.sopVersion.deleteMany({ where: inSops });
    await d.sop.deleteMany({ where: { id: { in: ids } } });
    await app.close();
  });

  it('the DSS Manager opens and exports all 17 reports, and every download is audited', async () => {
    const list = (await manager.get('/api/reports').expect(200)).body as ReportListItem[];
    expect(list).toHaveLength(17);
    expect(list.every((r) => r.canView && r.canExport)).toBe(true);

    const since = new Date();
    for (const report of REPORTS) {
      const view = (await manager.get(`/api/reports/${report.key}`).expect(200)).body as ReportView;
      expect(view.columns).toEqual(REPORT_COLUMNS[report.key]);
      expect(view.canExport).toBe(true);
      const file = await download(manager, `/api/reports/${report.key}/export?format=xlsx`).expect(
        200,
      );
      expect(file.headers['content-type']).toMatch(/spreadsheetml/);
      expect(file.headers['content-disposition']).toMatch(/\.xlsx/);
      expect((file.body as Buffer).subarray(0, 2).toString('latin1')).toBe('PK');
    }
    const pdf = await download(manager, '/api/reports/weekly/export?format=pdf').expect(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const exported = await db().auditLog.findMany({
      where: { action: 'REPORT_EXPORTED', occurredAt: { gte: since } },
    });
    expect(new Set(exported.map((e) => e.entityId)).size).toBe(17);
    expect(exported).toHaveLength(18);
  });

  it('a user without the right gets 403; viewing within scope stays open', async () => {
    await reviewer.get('/api/reports/oversla/export?format=xlsx').expect(403);
    const view = (await reviewer.get('/api/reports/oversla').expect(200)).body as ReportView;
    expect(view.canExport).toBe(false);
    expect(view.rows.map((r) => r.sopCode)).not.toContain(near.code);
    await reviewer.get('/api/reports/audit').expect(403);
    await head.get('/api/reports/audit/export?format=csv').expect(403);
    await mbd.get('/api/reports/cycle/export?format=xlsx').expect(403);
    await manager.get('/api/reports/nothing').expect(404);
    await manager.get('/api/reports/oversla/export?format=pdf').expect(400);
    await manager.get('/api/reports/oversla/export?format=doc').expect(400);
    await manager.get('/api/reports/oversla?warehouseId=abc').expect(400);
  });

  it('exports contain only in-scope rows (A-16)', async () => {
    const mine = await csv(manager, 'register');
    expect(mine.charCodeAt(0)).toBe(0xfeff);
    expect(mine).toContain(near.code);
    expect(mine).toContain(far.code);

    const site = await csv(head, 'register');
    expect(site).toContain(near.code);
    expect(site).not.toContain(far.code);

    const client = await csv(mbd, 'register');
    expect(client).toContain(far.code);
    expect(client).not.toContain(near.code);

    expect(await csv(reviewer, 'register')).not.toContain(near.code);

    // An individual grant (8.4) gives the right to export; the scope still decides the rows.
    await head.get('/api/reports/oversla/export?format=csv').expect(403);
    const { id: wh04Id } = await db().warehouse.findUniqueOrThrow({ where: { code: 'WH04' } });
    await db().stageTask.updateMany({
      where: { workflow: { sopId: far.id }, stageNo: 1 },
      data: { dueAt: new Date(Date.now() - 86_400_000 * 3) },
    });
    await manager
      .put(`/api/users/${headId}/report-grants/oversla`, { effect: 'GRANT', reason: 'Site review' })
      .expect(200);
    const late = await csv(head, 'oversla');
    expect(late).toContain(near.code);
    expect(late).not.toContain(far.code);
    expect(await csv(manager, 'oversla', `&warehouseId=${wh04Id}`)).toContain(far.code);
  });

  it('the home dashboard counts what the person may see', async () => {
    const home = (await manager.get('/api/dashboard/home?period=month').expect(200))
      .body as HomeView;
    expect(home.kpis.openItems).toBeGreaterThanOrEqual(2);
    expect(home.kpis.overSla).toBeGreaterThanOrEqual(1);
    expect(home.alerts[0]?.severity).toBe('CRITICAL');
    expect(home.alerts).toContainEqual(
      expect.objectContaining({ severity: 'CRITICAL', link: `/sops/${near.id}` }),
    );
    expect(home.byWarehouse.find((w) => w.code === 'WH01')!.overSla).toBeGreaterThanOrEqual(1);
    expect(home.byTeam.map((t) => t.teamKey)).toEqual(['DSS', 'MBD', 'OPS']);
    expect(home.modules.map((m) => m.key)).toContain('sop');

    const site = (await head.get('/api/dashboard/home').expect(200)).body as HomeView;
    expect(site.byWarehouse.map((w) => w.code)).toEqual(['WH01']);
    expect(site.alerts.map((a) => a.link)).not.toContain(`/sops/${far.id}`);

    const filtered = (await manager.get(`/api/dashboard/home?warehouseId=${wh04}`).expect(200))
      .body as HomeView;
    expect(filtered.byWarehouse.map((w) => w.code)).toEqual(['WH04']);
    expect(filtered.alerts.map((a) => a.link)).not.toContain(`/sops/${near.id}`);
    await manager.get('/api/dashboard/home?period=decade').expect(400);
  });

  it('the SOP overview, heatmap drill-down, warehouse and client views follow the scope', async () => {
    const sop = (await manager.get(`/api/dashboard/sop?warehouseId=${wh01}`).expect(200))
      .body as SopDashboardView;
    expect(sop.register.map((s) => s.code)).toContain(near.code);
    expect(sop.register.map((s) => s.code)).not.toContain(far.code);
    expect(sop.register[0]!.stage?.sla).toBe('OVER_SLA');
    expect(sop.pipeline.find((p) => p.stageNo === 2)!.overSla).toBeGreaterThanOrEqual(1);
    const cell = sop.heat.cells.find((c) => c.warehouseId === wh01 && c.stageNo === 2)!;
    expect(cell.count).toBeGreaterThanOrEqual(1);
    expect(sop.teams.find((t) => t.teamKey === 'DSS')!.assignees.length).toBeGreaterThanOrEqual(1);

    const over = (await manager.get('/api/dashboard/sop?state=OVER_SLA').expect(200))
      .body as SopDashboardView;
    expect(over.register.every((s) => s.stage?.sla === 'OVER_SLA')).toBe(true);

    const drill = (
      await manager.get(`/api/reports/drill?warehouseId=${wh01}&stageNo=2`).expect(200)
    ).body as ReportView;
    expect(drill.rows.map((r) => r.sopCode)).toContain(near.code);
    expect(drill.rows.every((r) => String(r.stage).startsWith('2.'))).toBe(true);

    await head.get(`/api/dashboard/warehouses/${wh04}`).expect(404);
    const house = (await manager.get(`/api/dashboard/warehouses/${wh04}`).expect(200))
      .body as WarehouseDashboardView;
    expect(house.clients.find((c) => c.clientId === scd)?.sop?.code).toBe(far.code);

    await mbd.get(`/api/dashboard/clients/${scg}`).expect(404);
    const client = (await mbd.get(`/api/dashboard/clients/${scd}`).expect(200))
      .body as ClientDashboardView;
    expect(client.sops.map((s) => s.sop.code)).toEqual([far.code]);
    expect(client.sops[0]!.versions[0]).toMatchObject({ versionNo: 1 });
  });

  it('the weekly PDF: made once per week by the worker, kept for those who see everything', async () => {
    const store = app.get(LocalFileStore);
    const first = await generateWeeklyReport(db(), store, TEST_WEEK);
    expect(first.created).toBe(true);
    expect((await generateWeeklyReport(db(), store, TEST_WEEK)).created).toBe(false);

    const archive = (await manager.get('/api/reports/weekly/archive').expect(200))
      .body as WeeklyArchiveItem[];
    const kept = archive.find((a) => a.weekEnding === TEST_WEEK)!;
    expect(kept.id).toBe(first.id);
    const file = await download(manager, `/api/reports/weekly/archive/${kept.id}`).expect(200);
    expect((file.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // A Site Head may download the weekly PDF, but only a copy limited to their own scope.
    await head.get('/api/reports/weekly/archive').expect(403);
    await head.get(`/api/reports/weekly/archive/${kept.id}`).expect(403);
    const own = await download(head, '/api/reports/weekly/export?format=pdf').expect(200);
    expect((own.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const rows = (await head.get('/api/reports/weekly').expect(200)).body as ReportView;
    const warehouses = rows.rows.filter((r) => r.section === 'By warehouse').map((r) => r.item);
    expect(warehouses).toEqual(['WH01']);
  });

  it('the weekly PDF goes to the DSS Manager and the people added to the list (B-08)', async () => {
    const weekly = await db().weeklyReport.findUniqueOrThrow({
      where: { weekEnding: new Date(`${TEST_WEEK}T00:00:00.000Z`) },
    });
    const managerId = (
      await db().user.findUniqueOrThrow({ where: { email: 'dss.manager@example.com' } })
    ).id;
    const notice = await db().notification.findFirst({
      where: {
        userId: managerId,
        kind: 'WEEKLY_REPORT_READY',
        dedupeKey: { startsWith: `weekly:${weekly.id}:` },
      },
    });
    expect(notice?.link).toBe('/reports/weekly');
    const emailed = await db().job.count({
      where: { type: 'notifications.email', dedupeKey: `weekly:${weekly.id}:${managerId}:email` },
    });
    expect(emailed).toBe(1);

    const list = (await manager.get('/api/reports/weekly/recipients').expect(200))
      .body as WeeklyRecipientsView;
    expect(list.managers.map((m) => m.id)).toContain(managerId);
    expect(list.candidates.map((c) => c.id)).toContain(headId);
    await owner.get('/api/reports/weekly/recipients').expect(403);
    await owner.post('/api/reports/weekly/recipients', { userId: headId }).expect(403);

    try {
      const added = (
        await manager.post('/api/reports/weekly/recipients', { userId: headId }).expect(200)
      ).body as WeeklyRecipientsView;
      expect(added.added.map((a) => a.id)).toEqual([headId]);
      expect(added.candidates.map((c) => c.id)).not.toContain(headId);
      await head.get('/api/reports/weekly/archive').expect(200);
      const view = await download(head, `/api/reports/weekly/archive/${weekly.id}/view`).expect(
        200,
      );
      expect(view.headers['content-disposition']).toMatch(/^inline;/);
      await manager.post(`/api/reports/weekly/recipients/${headId}/remove`, {}).expect(200);
      await head.get('/api/reports/weekly/archive').expect(403);
      await manager.post(`/api/reports/weekly/recipients/${headId}/remove`, {}).expect(404);
      const audit = await db().auditLog.findMany({
        where: { action: { startsWith: 'WEEKLY_RECIPIENT_' }, entityId: String(headId) },
      });
      expect(audit.map((a) => a.action).sort()).toEqual([
        'WEEKLY_RECIPIENT_ADDED',
        'WEEKLY_RECIPIENT_REMOVED',
      ]);
    } finally {
      await db().weeklyReportRecipient.deleteMany({ where: { userId: headId } });
      await db().notification.deleteMany({ where: { kind: 'WEEKLY_REPORT_READY' } });
    }
  });

  it('the audit viewer filters by action and shows who exported what', async () => {
    const view = (
      await manager.get('/api/reports/audit?action=REPORT_EXPORTED&entityType=Report').expect(200)
    ).body as ReportView;
    expect(view.rows.length).toBeGreaterThan(0);
    expect(view.rows.every((r) => r.action === 'REPORT_EXPORTED')).toBe(true);
    expect(view.rows.map((r) => r.actor)).toContain('Test Site Head WH01');

    const users = (await manager.get('/api/reports/users?search=sitehead.wh01').expect(200))
      .body as ReportView;
    expect(users.rows).toEqual([
      expect.objectContaining({
        fullName: 'Test Site Head WH01',
        warehouses: 'None',
        siteHeadOf: 'WH01',
      }),
    ]);
  });
});

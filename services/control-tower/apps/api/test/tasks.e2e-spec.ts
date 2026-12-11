import type { INestApplication } from '@nestjs/common';
import { runSlaScan } from '@dss/server';
import { addSlaDays, dateKeyOf, type TaskListView, type WorkflowSnapshot } from '@dss/shared';
import type { App } from 'supertest/types.js';
import { cleanNotices, createTestApp, prismaOf, signIn } from './helpers.js';

type Agent = Awaited<ReturnType<typeof signIn>>;

const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
const TODAY = dateKeyOf(new Date());

interface Workflow {
  id: number;
  rowVersion: number;
  currentStageNo: number | null;
}

/**
 * Step 8 "done when" (build plan): completing a stage creates the next task with the right due
 * date, one in-app notice and one e-mail job, and a second scan sends nothing new. Also My Tasks,
 * the team queue, reassignment (B-14), the routing of overdue notices (P-10) and the templates.
 * Uses WH02 with client SCB and cleans up after itself. Six sign-ins.
 */
describe('Tasks and notifications (e2e)', () => {
  let app: INestApplication<App>;
  let manager: Agent;
  let owner: Agent;
  let dss2: Agent;
  let mbd: Agent;
  let mbdManager: Agent;
  let head: Agent;
  let ids: Record<'manager' | 'owner' | 'dss2' | 'mbd' | 'head', number>;
  let sop: number;
  const link = () => `/sops/${sop}`;
  const db = () => prismaOf(app);

  const workflow = async (agent: Agent) =>
    ((await agent.get(`/api/sops/${sop}`).expect(200)).body as { workflow: Workflow }).workflow;
  const act = async (agent: Agent, body: object, status = 200) => {
    const wf = await workflow(agent);
    return agent
      .post(`/api/workflows/${wf.id}/actions`, { rowVersion: wf.rowVersion, ...body })
      .expect(status);
  };
  const complete = (outcome: string, details?: object, comment?: string) => ({
    type: 'COMPLETE',
    outcome,
    details,
    comment,
  });
  const notices = (userId: number) =>
    db().notification.findMany({ where: { userId, link: link() }, orderBy: { id: 'asc' } });
  const kinds = async (userId: number) => (await notices(userId)).map((n) => n.kind);
  const emailJobs = async (userId: number, kind: string) =>
    (await db().job.findMany({ where: { type: 'notifications.email' } })).filter((j) => {
      const p = j.payload as { userId: number; kind: string; link: string };
      return p.userId === userId && p.kind === kind && p.link === link();
    });
  const currentTask = async () => {
    const wf = await db().workflow.findFirstOrThrow({ where: { sopId: sop } });
    return db().stageTask.findFirstOrThrow({
      where: { workflowId: wf.id, stageNo: wf.currentStageNo!, draftNo: wf.draftNo },
    });
  };
  const listed = (view: TaskListView) => view.tasks.filter((t) => t.sopId === sop);

  beforeAll(async () => {
    app = await createTestApp();
    const userId = async (email: string) =>
      (await db().user.findUniqueOrThrow({ where: { email } })).id;
    ids = {
      manager: await userId('dss.manager@example.com'),
      owner: await userId('dss.member1@example.com'),
      dss2: await userId('dss.member2@example.com'),
      mbd: await userId('mbd.member@example.com'),
      head: await userId('sitehead.wh02@example.com'),
    };
    manager = await signIn(app, 'dss.manager@example.com');
    owner = await signIn(app, 'dss.member1@example.com');
    dss2 = await signIn(app, 'dss.member2@example.com');
    mbd = await signIn(app, 'mbd.member@example.com');
    mbdManager = await signIn(app, 'mbd.manager@example.com');
    head = await signIn(app, 'sitehead.wh02@example.com');
    const WH02 = (await db().warehouse.findUniqueOrThrow({ where: { code: 'WH02' } })).id;
    const SCB = (await db().client.findUniqueOrThrow({ where: { code: 'SCB' } })).id;
    sop = (
      await manager
        .post('/api/sops', {
          warehouseId: WH02,
          ownerUserId: ids.owner,
          level: 'CLIENT',
          clientId: SCB,
          title: 'Returns handling (made-up)',
        })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    const d = db();
    const inSops = { sopId: sop };
    await cleanNotices(d, [sop]);
    await d.notificationTemplate.deleteMany({ where: { key: 'STAGE_STARTED' } });
    const files = await d.storedFile.findMany({ where: inSops, select: { id: true } });
    const versions = await d.sopVersion.findMany({ where: inSops, select: { id: true } });
    const fileIds = new Set(files.map((f) => f.id));
    const versionIds = new Set(versions.map((v) => v.id));
    const jobs = await d.job.findMany({ where: { type: { in: ['files.scan', 'files.archive'] } } });
    await d.job.deleteMany({
      where: {
        id: {
          in: jobs
            .filter((j) => {
              const p = j.payload as { fileId?: number; versionId?: number };
              return fileIds.has(p.fileId ?? 0) || versionIds.has(p.versionId ?? 0);
            })
            .map((j) => j.id),
        },
      },
    });
    await d.storedFile.deleteMany({ where: inSops });
    await d.stageEvent.deleteMany({ where: { workflow: inSops } });
    await d.stageInterval.deleteMany({ where: { stageTask: { workflow: inSops } } });
    await d.reviewerNomination.deleteMany({ where: inSops });
    await d.stageTask.deleteMany({ where: { workflow: inSops } });
    const workItems = await d.workflow.findMany({ where: inSops, select: { workItemId: true } });
    await d.workflow.deleteMany({ where: inSops });
    await d.workItem.deleteMany({ where: { id: { in: workItems.map((w) => w.workItemId) } } });
    await d.sop.updateMany({ where: { id: sop }, data: { currentActiveVersionId: null } });
    await d.sopVersion.updateMany({ where: inSops, data: { supersededById: null } });
    await d.sopDraft.deleteMany({ where: { version: inSops } });
    await d.sopVersion.deleteMany({ where: inSops });
    await d.sop.deleteMany({ where: { id: sop } });
    await app.close();
  });

  it('completing a stage creates the next task, one in-app notice and one e-mail job; a second scan sends nothing new', async () => {
    await owner.post(`/api/sops/${sop}/workflow`, {}).expect(201);
    // The owner started it and holds stage 1: nobody is told about their own action.
    expect(await kinds(ids.owner)).toEqual([]);
    await owner
      .upload(`/api/sops/${sop}/files`, { kind: 'SOP_DOCUMENT' }, PDF, 'Procedure.pdf')
      .expect(201);
    await act(manager, complete('DRAFT_READY'));

    const task = await currentTask();
    expect(task).toMatchObject({ stageNo: 2, status: 'IN_PROGRESS', assigneeUserId: ids.owner });
    const wf = await db().workflow.findFirstOrThrow({ where: { sopId: sop } });
    const slaDays = (wf.snapshot as unknown as WorkflowSnapshot).stages.find(
      (s) => s.stageNo === 2,
    )!.slaDays;
    const holidays = new Set(
      (await db().holiday.findMany()).map((h) => h.date.toISOString().slice(0, 10)),
    );
    expect(task.dueAt).toEqual(addSlaDays(task.startedAt!, slaDays, { holidays }));

    expect(await kinds(ids.owner)).toEqual(['STAGE_STARTED']);
    expect(await emailJobs(ids.owner, 'STAGE_STARTED')).toHaveLength(1);
    const [notice] = await notices(ids.owner);
    expect(notice.title).toMatch(/is with you/);
    expect(notice.body).toContain('Hello Test DSS Member One');

    await runSlaScan(db());
    const before = await db().notification.count();
    const again = await runSlaScan(db());
    expect(again).toMatchObject({ inApp: 0, emails: 0 });
    expect(await db().notification.count()).toBe(before);
  });

  it('overdue goes to the assignee and team lead; long waiting and escalation to the DSS Manager, once each (P-10)', async () => {
    const task = await currentTask();
    const holidays = { holidays: new Set<string>() };
    const late = addSlaDays(task.dueAt!, 7, holidays);
    await runSlaScan(db(), late);
    expect(await kinds(ids.manager)).toEqual(['OVERDUE', 'LONG_WAITING', 'ESCALATION']);
    expect(await kinds(ids.owner)).toContain('OVERDUE');
    expect(await kinds(ids.owner)).not.toContain('ESCALATION');
    expect(await emailJobs(ids.manager, 'ESCALATION')).toHaveLength(1);
    expect(await runSlaScan(db(), late)).toMatchObject({ inApp: 0, emails: 0 });
  });

  it('My Tasks and the team queue follow the assignee, the team and the scope', async () => {
    const mine = listed((await owner.get('/api/tasks/my').expect(200)).body);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ kind: 'STAGE', stageNo: 2, link: link(), teamKey: 'DSS' });
    expect(listed((await dss2.get('/api/tasks/my').expect(200)).body)).toEqual([]);

    const queue = (await dss2.get('/api/tasks/team').expect(200)).body as TaskListView;
    expect(queue).toMatchObject({ teamKey: 'DSS', teams: ['DSS'], canReassign: false });
    expect(listed(queue)).toHaveLength(1);
    await dss2.get('/api/tasks/team?team=MBD').expect(403);

    const mbdQueue = (await mbdManager.get('/api/tasks/team').expect(200)).body as TaskListView;
    expect(mbdQueue).toMatchObject({ teamKey: 'MBD', canReassign: false });
    await mbdManager.get('/api/tasks/team?team=DSS').expect(403);

    const all = (await manager.get('/api/tasks/team?team=DSS').expect(200)).body as TaskListView;
    expect(all).toMatchObject({ teams: ['DSS', 'MBD', 'OPS'], canReassign: true });
    expect(['ON_TRACK', 'DUE_SOON']).toContain(listed(all)[0].sla);
  });

  it('the DSS Manager reassigns within DSS (B-14); the new assignee is told', async () => {
    const task = await currentTask();
    const wf = await workflow(manager);
    const body = { rowVersion: wf.rowVersion, assigneeUserId: ids.dss2, reason: 'Owner on leave' };
    await dss2.post(`/api/tasks/${task.id}/reassign`, body).expect(403);
    await mbdManager.get(`/api/tasks/${task.id}/assignee-candidates`).expect(403);
    const candidates = (await manager.get(`/api/tasks/${task.id}/assignee-candidates`).expect(200))
      .body as { id: number }[];
    expect(candidates.map((c) => c.id)).toEqual(expect.arrayContaining([ids.owner, ids.dss2]));
    expect(candidates.map((c) => c.id)).not.toContain(ids.mbd);
    await manager
      .post(`/api/tasks/${task.id}/reassign`, { ...body, assigneeUserId: ids.mbd })
      .expect(400);
    await manager
      .post(`/api/tasks/${task.id}/reassign`, { ...body, rowVersion: wf.rowVersion - 1 })
      .expect(409);
    await manager.post(`/api/tasks/${task.id}/reassign`, body).expect(204);

    expect(listed((await dss2.get('/api/tasks/my').expect(200)).body)).toHaveLength(1);
    expect(listed((await owner.get('/api/tasks/my').expect(200)).body)).toEqual([]);
    expect(await kinds(ids.dss2)).toEqual(['TASK_REASSIGNED']);
    const audit = await db().auditLog.findFirst({
      where: { action: 'TASK_REASSIGNED', entityId: String(sop) },
    });
    expect(audit?.afterValue).toMatchObject({
      assignee: 'Test DSS Member Two',
      reason: 'Owner on leave',
    });
  });

  it('the bell: unread count, mark one read, mark all read; nobody reads another person’s notice', async () => {
    const view = (await dss2.get('/api/notifications').expect(200)).body as {
      unread: number;
      items: { id: number; kind: string; link: string; readAt: string | null }[];
    };
    expect(view.unread).toBeGreaterThanOrEqual(1);
    const mine = view.items.find((n) => n.link === link())!;
    expect(mine.kind).toBe('TASK_REASSIGNED');
    await owner.post(`/api/notifications/${mine.id}/read`).expect(404);
    await dss2.post(`/api/notifications/${mine.id}/read`).expect(204);
    const after = (await dss2.get('/api/notifications/unread-count').expect(200)).body;
    expect(after.unread).toBe(view.unread - 1);
    await owner.post('/api/notifications/read-all').expect(200);
    expect((await owner.get('/api/notifications/unread-count').expect(200)).body.unread).toBe(0);
  });

  it('the bell count is not activity, so it never keeps an idle session open', async () => {
    const quiet = new Date(Date.now() - 5 * 60_000);
    const session = await db().session.findFirstOrThrow({
      where: { userId: ids.dss2, endedAt: null },
      orderBy: { id: 'desc' },
    });
    await db().session.update({ where: { id: session.id }, data: { lastSeenAt: quiet } });
    await dss2.get('/api/notifications/unread-count').expect(200);
    const after = await db().session.findUniqueOrThrow({ where: { id: session.id } });
    expect(after.lastSeenAt).toEqual(quiet);
    await dss2.get('/api/tasks/my').expect(200);
    const touched = await db().session.findUniqueOrThrow({ where: { id: session.id } });
    expect(touched.lastSeenAt.getTime()).toBeGreaterThan(quiet.getTime());
  });

  it('the session timing tells when the session ends, and checking it is not activity', async () => {
    const quiet = new Date(Date.now() - 5 * 60_000);
    const session = await db().session.findFirstOrThrow({
      where: { userId: ids.dss2, endedAt: null },
      orderBy: { id: 'desc' },
    });
    await db().session.update({ where: { id: session.id }, data: { lastSeenAt: quiet } });
    const timing = (await dss2.get('/api/auth/session').expect(200)).body as {
      endsAt: string;
      expiresAt: string;
    };
    expect(Date.parse(timing.endsAt)).toBe(quiet.getTime() + 8 * 3_600_000);
    expect(timing.expiresAt).toBe(session.expiresAt.toISOString());
    const after = await db().session.findUniqueOrThrow({ where: { id: session.id } });
    expect(after.lastSeenAt).toEqual(quiet);
  });

  it('templates: only the administrator edits; the new wording and channels are used', async () => {
    await owner.get('/api/notification-templates').expect(403);
    const list = (await manager.get('/api/notification-templates').expect(200)).body as {
      kind: string;
    }[];
    expect(list.map((t) => t.kind)).toContain('ESCALATION');
    const bad = await manager
      .put('/api/notification-templates/STAGE_STARTED', {
        subject: '{sopCod} for you',
        body: 'Hello',
        sendInApp: true,
        sendEmail: true,
      })
      .expect(400);
    expect(JSON.stringify(bad.body)).toMatch(/Unknown placeholder/);
    await manager
      .put('/api/notification-templates/STAGE_STARTED', {
        subject: '{sopCode}: over to you, {recipientName}',
        body: 'Stage {stageName} is due on {dueDate}.',
        sendInApp: true,
        sendEmail: false,
      })
      .expect(200);

    await act(dss2, complete('ALIGNED', { agreementReference: 'Schedule 1' }));
    const started = (await notices(ids.owner)).filter((n) => n.kind === 'STAGE_STARTED');
    const { code } = await db().sop.findUniqueOrThrow({ where: { id: sop } });
    expect(started.at(-1)!.title).toBe(`${code}: over to you, Test DSS Member One`);
    expect(await emailJobs(ids.owner, 'STAGE_STARTED')).toHaveLength(1);
  });

  it('review requested, MBD stage started, client confirmation uploaded and new version Active', async () => {
    const wf = await workflow(owner);
    await owner
      .post(`/api/workflows/${wf.id}/reviewers`, { rowVersion: wf.rowVersion, userIds: [ids.dss2] })
      .expect(200);
    expect(await kinds(ids.dss2)).toContain('REVIEW_REQUESTED');
    const reviews = listed((await dss2.get('/api/tasks/my').expect(200)).body);
    expect(reviews.map((t) => t.kind)).toEqual(['REVIEW']);
    const wf2 = await workflow(dss2);
    await dss2
      .post(`/api/workflows/${wf2.id}/review`, { rowVersion: wf2.rowVersion, response: 'APPROVED' })
      .expect(200);
    await act(owner, complete('APPROVED'));

    expect(await kinds(ids.mbd)).toEqual(['STAGE_STARTED']);
    const mbdTask = await currentTask();
    const reassign = await manager
      .post(`/api/tasks/${mbdTask.id}/reassign`, {
        rowVersion: (await workflow(manager)).rowVersion,
        assigneeUserId: ids.dss2,
        reason: 'x',
      })
      .expect(409);
    expect(reassign.body.message).toMatch(/MBD owner/);

    const wf3 = await workflow(mbd);
    await mbd.upload(`/api/workflows/${wf3.id}/files`, {}, PDF, 'Client e-mail.pdf').expect(201);
    expect(await kinds(ids.owner)).toContain('CLIENT_CONFIRMATION_UPLOADED');
    expect(await kinds(ids.head)).toEqual(['CLIENT_CONFIRMATION_UPLOADED']);
    await act(mbd, complete('CONFIRMED', { sentOn: TODAY, respondedOn: TODAY }));
    const ack = { acknowledgedName: 'Test Site Head', acknowledgedOn: TODAY };
    await act(head, complete('ACKNOWLEDGED', ack, 'Briefed'));
    await act(owner, complete('PUBLISHED'));
    expect(await kinds(ids.head)).toEqual([
      'CLIENT_CONFIRMATION_UPLOADED',
      'STAGE_STARTED',
      'VERSION_ACTIVE',
    ]);
    // Stage 4, then stage 7 (the addendum) and the publication in the same action.
    expect(await kinds(ids.mbd)).toEqual(['STAGE_STARTED', 'STAGE_STARTED', 'VERSION_ACTIVE']);
  });

  it('reminds the MBD owner, the SOP owner and the MBD team lead when the addendum is still pending', async () => {
    const version = await db().sopVersion.findFirstOrThrow({ where: { sopId: sop } });
    const later = addSlaDays(version.effectiveAt!, 11, { holidays: new Set() });
    await runSlaScan(db(), later);
    expect(await kinds(ids.mbd)).toContain('ADDENDUM_PENDING');
    expect(await kinds(ids.owner)).toContain('ADDENDUM_PENDING');
    const { leadUserId } = await db().team.findUniqueOrThrow({ where: { key: 'MBD' } });
    expect(leadUserId).toBe(ids.manager);
    expect(await kinds(ids.manager)).toContain('ADDENDUM_PENDING');
    expect(await runSlaScan(db(), later)).toMatchObject({ inApp: 0, emails: 0 });
  });

  it('repeats the addendum reminder every time the set SLA days pass again (B-26)', async () => {
    const version = await db().sopVersion.findFirstOrThrow({ where: { sopId: sop } });
    const holidays = await db().holiday.findMany({ select: { date: true } });
    const calendar = { holidays: new Set(holidays.map((h) => h.date.toISOString().slice(0, 10))) };
    const reminders = () =>
      db().notification.count({ where: { userId: ids.mbd, kind: 'ADDENDUM_PENDING' } });
    const before = await reminders();
    const almost = addSlaDays(version.effectiveAt!, 19, calendar);
    await runSlaScan(db(), almost);
    expect(await reminders()).toBe(before);
    const second = addSlaDays(version.effectiveAt!, 21, calendar);
    await runSlaScan(db(), second);
    expect(await reminders()).toBe(before + 1);
    await runSlaScan(db(), second);
    expect(await reminders()).toBe(before + 1);
  });
});

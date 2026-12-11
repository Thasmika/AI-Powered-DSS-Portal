import type { INestApplication } from '@nestjs/common';
import { dateKeyOf } from '@dss/shared';
import type { App } from 'supertest/types.js';
import { cleanNotices, createTestApp, prismaOf, signIn } from './helpers.js';

type Agent = Awaited<ReturnType<typeof signIn>>;

const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');

const TODAY = dateKeyOf(new Date());
/** The fields each result records (Step 7), so this file can stay about the engine. */
const STAGE_DETAILS: Record<string, object> = {
  ALIGNED: { agreementReference: 'Clause 4.2' },
  DEVIATION: { agreementReference: 'Clause 4.2' },
  CONFIRMED: { sentOn: TODAY, respondedOn: TODAY },
  ACKNOWLEDGED: { acknowledgedName: 'Site Head WH02', acknowledgedOn: TODAY },
  ADDENDUM_UPDATED: { addendumReference: 'ADD-12', addendumDate: TODAY },
};

interface Stage {
  stageNo: number;
  slaDays: number;
  task: { status: string; assignee: { id: number } | null; dueAt: string | null } | null;
}
interface Workflow {
  id: number;
  status: string;
  rowVersion: number;
  currentStageNo: number | null;
  versionCode: string;
  draftCode: string;
  published: boolean;
  definition: { key: string; version: number };
  stages: Stage[];
  actions: { type: string }[];
}

/**
 * Step 6 "done when" (Decision Log section 11): a Client SOP runs stages 1 to 7 with the
 * gates, returns, hold, team checks and an atomic publish that two people try at once;
 * a new version is cancelled in two steps; a General SOP skips the client stages; and a
 * definition change leaves running workflows on their snapshot.
 * Uses WH02 (SCA is linked to WH01 and WH02) and cleans up after itself. Five sign-ins.
 */
describe('Workflow engine (e2e)', () => {
  let app: INestApplication<App>;
  let admin: Agent;
  let owner: Agent;
  let dss2: Agent;
  let mbd: Agent;
  let head: Agent;
  let ids: {
    WH02: number;
    SCA: number;
    owner: number;
    dss2: number;
    mbd: number;
    head: number;
  };
  let sca: number;
  let general: number;

  const detail = async (agent: Agent, sopId: number) =>
    (await agent.get(`/api/sops/${sopId}`).expect(200)).body as {
      workflow: Workflow;
      canStartWorkflow: boolean;
      versions: { code: string; documentStatus: string; addendumPending: boolean }[];
      history: { action: string }[];
    };

  /** One workflow action with the rowVersion the person just saw. */
  const act = async (
    agent: Agent,
    sopId: number,
    action: { type: string; outcome?: string; reason?: string; comment?: string },
    status = 200,
  ) => {
    const { workflow } = await detail(agent, sopId);
    const response = await agent
      .post(`/api/workflows/${workflow.id}/actions`, { rowVersion: workflow.rowVersion, ...action })
      .expect(status);
    return response.body as Workflow & { message?: string };
  };
  const complete = (outcome: string, comment?: string) => ({
    type: 'COMPLETE',
    outcome,
    comment,
    details: STAGE_DETAILS[outcome],
  });
  /** Stage 3 (Step 7): the owner nominates a reviewer, who approves; then the owner concludes. */
  const passReview = async (sopId: number) => {
    const { workflow } = await detail(owner, sopId);
    const nominated = await owner
      .post(`/api/workflows/${workflow.id}/reviewers`, {
        rowVersion: workflow.rowVersion,
        userIds: [ids.dss2],
      })
      .expect(200);
    await dss2
      .post(`/api/workflows/${workflow.id}/review`, {
        rowVersion: nominated.body.rowVersion,
        response: 'APPROVED',
      })
      .expect(200);
    await act(owner, sopId, complete('APPROVED'));
  };
  const uploadStageFile = async (agent: Agent, sopId: number, name: string) => {
    const { workflow } = await detail(agent, sopId);
    return agent.upload(`/api/workflows/${workflow.id}/files`, {}, PDF, name).expect(201);
  };
  const uploadDocument = (sopId: number, status = 201) =>
    owner
      .upload(`/api/sops/${sopId}/files`, { kind: 'SOP_DOCUMENT' }, PDF, 'Procedure.pdf')
      .expect(status);

  beforeAll(async () => {
    app = await createTestApp();
    const db = prismaOf(app);
    const users = await db.user.findMany({
      where: {
        email: {
          in: [
            'dss.member1@example.com',
            'dss.member2@example.com',
            'mbd.member@example.com',
            'sitehead.wh02@example.com',
          ],
        },
      },
    });
    const userId = (email: string) => users.find((u) => u.email === email)!.id;
    ids = {
      WH02: (await db.warehouse.findUniqueOrThrow({ where: { code: 'WH02' } })).id,
      SCA: (await db.client.findUniqueOrThrow({ where: { code: 'SCA' } })).id,
      owner: userId('dss.member1@example.com'),
      dss2: userId('dss.member2@example.com'),
      mbd: userId('mbd.member@example.com'),
      head: userId('sitehead.wh02@example.com'),
    };
    admin = await signIn(app, 'dss.manager@example.com');
    owner = await signIn(app, 'dss.member1@example.com');
    dss2 = await signIn(app, 'dss.member2@example.com');
    mbd = await signIn(app, 'mbd.member@example.com');
    head = await signIn(app, 'sitehead.wh02@example.com');

    const create = (body: object) =>
      admin
        .post('/api/sops', { warehouseId: ids.WH02, ownerUserId: ids.owner, ...body })
        .expect(201);
    sca = (
      await create({ level: 'CLIENT', clientId: ids.SCA, title: 'Outbound picking (made-up)' })
    ).body.id;
    general = (await create({ level: 'WAREHOUSE', title: 'Forklift safety (made-up)' })).body.id;
  });

  afterAll(async () => {
    const db = prismaOf(app);
    const sopIds = [sca, general].filter(Boolean);
    const inSops = { sopId: { in: sopIds } };
    await cleanNotices(db, sopIds);
    const files = await db.storedFile.findMany({ where: inSops, select: { id: true } });
    const fileIds = new Set(files.map((f) => f.id));
    const jobs = await db.job.findMany({
      where: { type: { in: ['files.scan', 'files.archive'] } },
    });
    const versions = await db.sopVersion.findMany({ where: inSops, select: { id: true } });
    const versionIds = new Set(versions.map((v) => v.id));
    await db.job.deleteMany({
      where: {
        id: {
          in: jobs
            .filter((j) => {
              const payload = j.payload as { fileId?: number; versionId?: number };
              return fileIds.has(payload.fileId ?? 0) || versionIds.has(payload.versionId ?? 0);
            })
            .map((j) => j.id),
        },
      },
    });
    await db.storedFile.deleteMany({ where: inSops });
    const inWorkflows = { workflow: inSops };
    await db.stageEvent.deleteMany({ where: inWorkflows });
    await db.stageInterval.deleteMany({ where: { stageTask: inWorkflows } });
    await db.reviewerNomination.deleteMany({ where: inSops });
    await db.stageTask.deleteMany({ where: inWorkflows });
    const workItems = await db.workflow.findMany({ where: inSops, select: { workItemId: true } });
    await db.workflow.deleteMany({ where: inSops });
    await db.workItem.deleteMany({ where: { id: { in: workItems.map((w) => w.workItemId) } } });
    await db.sop.updateMany({
      where: { id: { in: sopIds } },
      data: { currentActiveVersionId: null },
    });
    await db.sopVersion.updateMany({ where: inSops, data: { supersededById: null } });
    await db.sopDraft.deleteMany({ where: { version: inSops } });
    await db.sopVersion.deleteMany({ where: inSops });
    await db.sop.deleteMany({ where: { id: { in: sopIds } } });
    await app.close();
  });

  describe('Client SOP WH02-SCA', () => {
    it('done when: starts on V1 at stage 1 for the SOP owner, once', async () => {
      await dss2.post(`/api/sops/${sca}/workflow`, {}).expect(403);
      const started = (await owner.post(`/api/sops/${sca}/workflow`, {}).expect(201))
        .body as Workflow;
      expect(started).toMatchObject({
        status: 'IN_PROGRESS',
        currentStageNo: 1,
        versionCode: 'WH02-SCA-V1',
        draftCode: 'WH02-SCA-V1-D1',
        definition: { key: 'SOP_CLIENT' },
      });
      expect(started.stages.map((s) => s.stageNo)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(started.stages[0].task).toMatchObject({
        status: 'IN_PROGRESS',
        assignee: { id: ids.owner },
      });
      expect(started.actions.map((a) => a.type)).toContain('COMPLETE');
      await owner.post(`/api/sops/${sca}/workflow`, {}).expect(409);

      const item = await prismaOf(app).workItem.findUniqueOrThrow({
        where: { referenceCode: 'WH02-SCA-V1' },
      });
      expect(item).toMatchObject({
        status: 'IN_PROGRESS',
        teamKey: 'DSS',
        assigneeUserId: ids.owner,
        warehouseId: ids.WH02,
        clientId: ids.SCA,
      });
    });

    it('done when: stage 1 needs the document; a deviation at stage 2 starts draft 2', async () => {
      const noDocument = await act(owner, sca, complete('DRAFT_READY'), 400);
      expect(noDocument.message).toMatch(/Upload the SOP document/);
      await uploadDocument(sca);
      await act(owner, sca, complete('DRAFT_READY'));
      const inApproval = await detail(owner, sca);
      expect(inApproval.workflow.currentStageNo).toBe(2);
      expect(inApproval.versions[0].documentStatus).toBe('IN_APPROVAL');
      const locked = await uploadDocument(sca, 409);
      expect(locked.body.message).toMatch(/stage 2/);

      await act(dss2, sca, complete('DEVIATION'), 400);
      const returned = await act(dss2, sca, complete('DEVIATION', 'Clause 4.2 differs'));
      expect(returned).toMatchObject({
        currentStageNo: 1,
        draftCode: 'WH02-SCA-V1-D2',
      });
      const after = await detail(owner, sca);
      expect(after.versions[0].documentStatus).toBe('DRAFT');
      expect(after.history.map((h) => h.action)).toContain('STAGE_COMPLETED');
    });

    it('done when: only the MBD owner confirms, and only with the client confirmation (BR-08)', async () => {
      await uploadDocument(sca);
      await act(owner, sca, complete('DRAFT_READY'));
      await act(dss2, sca, complete('ALIGNED'));
      await passReview(sca);

      const atStage4 = await detail(mbd, sca);
      expect(atStage4.workflow.currentStageNo).toBe(4);
      expect(atStage4.workflow.stages[3].task?.assignee?.id).toBe(ids.mbd);
      expect(atStage4.workflow.actions.map((a) => a.type)).toContain('COMPLETE');
      await act(owner, sca, complete('CONFIRMED'), 403);
      await act(mbd, sca, complete('CONFIRMED'), 400);

      const filesUrl = `/api/workflows/${atStage4.workflow.id}/files`;
      await owner.upload(filesUrl, {}, PDF, 'confirmation.pdf').expect(403);
      const evidence = await mbd.upload(filesUrl, {}, PDF, 'Client e-mail.pdf').expect(201);
      expect(evidence.body).toMatchObject({ kind: 'EVIDENCE', stageNo: 4 });
      await act(mbd, sca, complete('CONFIRMED'));

      const atStage5 = await detail(head, sca);
      expect(atStage5.workflow.stages[4].task?.assignee?.id).toBe(ids.head);
    });

    it('done when: a hold stops the clock and the work; only the owner or manager holds', async () => {
      await act(head, sca, { type: 'HOLD', reason: 'x' }, 403);
      await act(owner, sca, { type: 'HOLD' }, 400);
      const held = await act(owner, sca, { type: 'HOLD', reason: 'Site closed for stock count' });
      expect(held.stages[4].task?.status).toBe('ON_HOLD');
      await act(head, sca, complete('ACKNOWLEDGED', 'Read'), 409);

      // Pretend the hold started two days ago, then resume.
      const db = prismaOf(app);
      const task = await db.stageTask.findFirstOrThrow({
        where: { workflowId: held.id, stageNo: 5 },
      });
      await db.stageTask.update({
        where: { id: task.id },
        data: { statusChangedAt: new Date(Date.now() - 2 * 86_400_000) },
      });
      const resumed = await act(owner, sca, { type: 'RESUME' });
      expect(resumed.stages[4].task?.status).toBe('IN_PROGRESS');
      const after = await db.stageTask.findUniqueOrThrow({ where: { id: task.id } });
      expect(after.holdSeconds).toBeGreaterThanOrEqual(2 * 86_400);
      const interval = await db.stageInterval.findFirstOrThrow({ where: { stageTaskId: task.id } });
      expect(interval).toMatchObject({ kind: 'HOLD', reason: 'Site closed for stock count' });
      expect(interval.endedAt).not.toBeNull();

      await act(head, sca, complete('ACKNOWLEDGED'), 400);
      await act(head, sca, complete('ACKNOWLEDGED', 'Briefed the shift leads'));
    });

    it('done when: two people publish at the same moment; one wins and one version is Active', async () => {
      const { workflow } = await detail(owner, sca);
      expect(workflow.currentStageNo).toBe(6);
      const body = { rowVersion: workflow.rowVersion, ...complete('PUBLISHED') };
      const url = `/api/workflows/${workflow.id}/actions`;
      const results = await Promise.all([owner.post(url, body), admin.post(url, body)]);
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);

      const db = prismaOf(app);
      const versions = await db.sopVersion.findMany({ where: { sopId: sca } });
      expect(versions.filter((v) => v.documentStatus === 'ACTIVE')).toHaveLength(1);
      expect(versions.filter((v) => v.activeKey !== null)).toHaveLength(1);
      const sop = await db.sop.findUniqueOrThrow({ where: { id: sca } });
      expect(sop.currentActiveVersionId).toBe(versions[0].id);
      expect(versions[0]).toMatchObject({ openKey: null, addendumPending: true });
      const archiveJobs = await db.job.findMany({ where: { type: 'files.archive' } });
      expect(archiveJobs.map((j) => j.payload)).toContainEqual({ versionId: versions[0].id });

      const after = await detail(owner, sca);
      expect(after.workflow).toMatchObject({ currentStageNo: 7, published: true });
      await act(owner, sca, { type: 'REQUEST_CANCEL', reason: 'Too late' }, 409);
    });

    it('done when: the addendum completes the workflow and clears the pending flag', async () => {
      await act(owner, sca, complete('ADDENDUM_UPDATED', 'A-12'), 403);
      const addendum = await uploadStageFile(mbd, sca, 'Addendum 12.pdf');
      expect(addendum.body).toMatchObject({ kind: 'ADDENDUM', stageNo: 7 });
      const done = await act(mbd, sca, complete('ADDENDUM_UPDATED', 'Addendum A-12 signed'));
      expect(done).toMatchObject({ status: 'COMPLETED', currentStageNo: null });
      const after = await detail(owner, sca);
      expect(after.versions[0]).toMatchObject({ documentStatus: 'ACTIVE', addendumPending: false });
      expect(after.canStartWorkflow).toBe(true);
      const item = await prismaOf(app).workItem.findUniqueOrThrow({
        where: { referenceCode: 'WH02-SCA-V1' },
      });
      expect(item).toMatchObject({ status: 'COMPLETED', assigneeUserId: null });
    });

    it('done when: a new version needs a reason and is cancelled in two steps (A-05)', async () => {
      const missing = await owner.post(`/api/sops/${sca}/workflow`, {}).expect(400);
      expect(missing.body.issues[0].field).toBe('reason');
      const v2 = (
        await owner
          .post(`/api/sops/${sca}/workflow`, { reason: 'PROCESS_CHANGE', reasonNote: 'New dock' })
          .expect(201)
      ).body as Workflow;
      expect(v2).toMatchObject({ versionCode: 'WH02-SCA-V2', draftCode: 'WH02-SCA-V2-D1' });

      await act(owner, sca, { type: 'REQUEST_CANCEL', reason: 'Dock plan dropped' });
      await act(owner, sca, complete('DRAFT_READY'), 409);
      await act(owner, sca, { type: 'APPROVE_CANCEL' }, 403);
      const cancelled = await act(admin, sca, { type: 'APPROVE_CANCEL' });
      expect(cancelled.status).toBe('CANCELLED');

      const after = await detail(owner, sca);
      expect(after.versions.map((v) => [v.code, v.documentStatus])).toEqual([
        ['WH02-SCA-V2', 'CANCELLED'],
        ['WH02-SCA-V1', 'ACTIVE'],
      ]);
      expect(after.history.map((h) => h.action)).toEqual(
        expect.arrayContaining(['CANCEL_REQUESTED', 'WORKFLOW_CANCELLED', 'VERSION_PUBLISHED']),
      );
    });
  });

  describe('General SOP WH02-General', () => {
    it('done when: skips the client stages, needs the DSS Manager to skip, ends at the publish', async () => {
      const started = (await owner.post(`/api/sops/${general}/workflow`, {}).expect(201))
        .body as Workflow;
      expect(started.definition.key).toBe('SOP_GENERAL');
      expect(started.stages.map((s) => s.stageNo)).toEqual([1, 2, 3, 5, 6]);
      await uploadDocument(general);
      await act(owner, general, complete('DRAFT_READY'));
      await uploadStageFile(owner, general, 'Safety standard.pdf');
      await act(owner, general, complete('ALIGNED'));
      await passReview(general);

      await act(owner, general, { type: 'SKIP', reason: 'Site Head away' }, 403);
      await act(admin, general, { type: 'SKIP' }, 400);
      const skipped = await act(admin, general, { type: 'SKIP', reason: 'Site Head away' });
      expect(skipped.currentStageNo).toBe(6);
      expect(skipped.stages[3].task?.status).toBe('SKIPPED');

      const done = await act(owner, general, complete('PUBLISHED'));
      expect(done).toMatchObject({ status: 'COMPLETED', published: true });
      const after = await detail(owner, general);
      expect(after.versions[0]).toMatchObject({ documentStatus: 'ACTIVE', addendumPending: false });
    });

    it('done when: a definition change raises its version; running workflows keep their snapshot', async () => {
      await owner.post(`/api/sops/${general}/workflow`, { reason: 'PERIODIC_REVIEW' }).expect(201);
      const running = (await detail(owner, general)).workflow;
      const url = '/api/workflow-definitions/SOP_GENERAL';
      await dss2.get('/api/workflow-definitions').expect(403);
      const definition = (await admin.get(url).expect(200)).body as {
        version: number;
        stages: { stageNo: number; slaDays: number; appliesLocked: boolean }[];
      };
      expect(running.definition.version).toBe(definition.version);
      expect(definition.stages[0].appliesLocked).toBe(true);

      // The screen sends back the editable fields only.
      const editable = [
        'stageNo',
        'name',
        'teamKey',
        'slaDays',
        'evidence',
        'applies',
        'allowReturn',
      ];
      const stages = definition.stages.map((s) =>
        Object.fromEntries(Object.entries(s).filter(([field]) => editable.includes(field))),
      ) as { stageNo: number; slaDays: number; applies: boolean }[];
      const bad = await admin
        .put(url, { stages: stages.map((s) => (s.stageNo === 1 ? { ...s, applies: false } : s)) })
        .expect(400);
      expect(bad.body.issues[0].field).toBe('stages.0.applies');

      const changed = await admin
        .put(url, { stages: stages.map((s) => (s.stageNo === 2 ? { ...s, slaDays: 4 } : s)) })
        .expect(200);
      expect(changed.body.version).toBe(definition.version + 1);
      try {
        const still = (await detail(owner, general)).workflow;
        expect(still.definition.version).toBe(definition.version);
        expect(still.stages[1].slaDays).toBe(3);

        const codes = async (query: string) =>
          (await owner.get(`/api/sops?${query}`).expect(200)).body.items.map(
            (s: { code: string; stage: { stageNo: number } | null }) => [s.code, s.stage?.stageNo],
          );
        expect(await codes(`warehouseId=${ids.WH02}&stageNo=1`)).toEqual([['WH02-General', 1]]);
        expect(await codes(`warehouseId=${ids.WH02}&teamKey=OPS`)).toEqual([]);
        expect(await codes(`warehouseId=${ids.WH02}&assigneeUserId=${ids.owner}`)).toEqual([
          ['WH02-General', 1],
        ]);
      } finally {
        await admin.put(url, { stages }).expect(200);
      }
    });
  });
});

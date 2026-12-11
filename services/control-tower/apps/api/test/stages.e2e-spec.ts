import type { INestApplication } from '@nestjs/common';
import { dateKeyOf } from '@dss/shared';
import type { App } from 'supertest/types.js';
import { cleanNotices, createTestApp, prismaOf, signIn } from './helpers.js';

type Agent = Awaited<ReturnType<typeof signIn>>;

const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 1),
]);
const TODAY = dateKeyOf(new Date());

interface Review {
  id: number;
  draftNo: number;
  reviewer: { id: number };
  response: string | null;
  comment: string | null;
}
interface Workflow {
  id: number;
  status: string;
  rowVersion: number;
  currentStageNo: number | null;
  draftCode: string;
  stages: {
    stageNo: number;
    detailFields: string[];
    task: { status: string; outcome: string | null; details: object | null } | null;
  }[];
  reviews: Review[];
  review: { canNominate: boolean; myNominationId: number | null };
}

/**
 * Step 7 "done when" (build plan): one client SOP and one General SOP go to publication
 * through every stage's own fields, including a review rejection and a client change request.
 * Reviewers are nominated from any team and see only the SOPs they review (B-15, A-40).
 * Uses WH03 (client SCC, Site Head WH02 and WH03) and cleans up after itself. Six sign-ins.
 */
describe('SOP stages (e2e)', () => {
  let app: INestApplication<App>;
  let manager: Agent;
  let owner: Agent;
  let mbd: Agent;
  let head: Agent;
  let reviewer: Agent;
  let supervisor: Agent;
  let ids: Record<'WH03' | 'SCC' | 'owner' | 'reviewer' | 'supervisor', number>;
  let client: number;
  let general: number;

  const detail = async (agent: Agent, sopId: number) =>
    (await agent.get(`/api/sops/${sopId}`).expect(200)).body as {
      workflow: Workflow;
      versions: { code: string; documentStatus: string; addendumPending: boolean }[];
      history: { action: string }[];
    };

  const act = async (agent: Agent, sopId: number, action: object, status = 200) => {
    const { workflow } = await detail(agent, sopId);
    const response = await agent
      .post(`/api/workflows/${workflow.id}/actions`, { rowVersion: workflow.rowVersion, ...action })
      .expect(status);
    return response.body as Workflow & { message?: string };
  };
  const complete = (outcome: string, comment?: string, details?: object) => ({
    type: 'COMPLETE',
    outcome,
    comment,
    details,
  });
  /** A reviewer-side request on the workflow, with the rowVersion they just saw. */
  const review = async (agent: Agent, sopId: number, path: string, body: object, status = 200) => {
    const { workflow } = await detail(agent, sopId);
    const response = await agent
      .post(`/api/workflows/${workflow.id}/${path}`, { rowVersion: workflow.rowVersion, ...body })
      .expect(status);
    return response.body as Workflow & { message?: string };
  };
  const stageFile = async (agent: Agent, sopId: number, name: string, fields = {}, file = PDF) => {
    const { workflow } = await detail(agent, sopId);
    return agent.upload(`/api/workflows/${workflow.id}/files`, fields, file, name);
  };
  /** Stage 1 of a new draft: upload the document and hand it on. */
  const draftReady = async (sopId: number) => {
    await owner
      .upload(`/api/sops/${sopId}/files`, { kind: 'SOP_DOCUMENT' }, PDF, 'Procedure.pdf')
      .expect(201);
    await act(owner, sopId, complete('DRAFT_READY'));
  };
  const aligned = { agreementReference: 'Schedule 2, clause 4' };
  /** Stage 3 with one reviewer who approves. */
  const approvedReview = async (sopId: number) => {
    await review(owner, sopId, 'reviewers', { userIds: [ids.reviewer] });
    await review(reviewer, sopId, 'review', { response: 'APPROVED' });
    await act(owner, sopId, complete('APPROVED'));
  };

  beforeAll(async () => {
    app = await createTestApp();
    const db = prismaOf(app);
    const userId = async (email: string) =>
      (await db.user.findUniqueOrThrow({ where: { email } })).id;
    ids = {
      WH03: (await db.warehouse.findUniqueOrThrow({ where: { code: 'WH03' } })).id,
      SCC: (await db.client.findUniqueOrThrow({ where: { code: 'SCC' } })).id,
      owner: await userId('dss.member1@example.com'),
      reviewer: await userId('reviewer@example.com'),
      supervisor: await userId('ops.supervisor@example.com'),
    };
    manager = await signIn(app, 'dss.manager@example.com');
    owner = await signIn(app, 'dss.member1@example.com');
    mbd = await signIn(app, 'mbd.member@example.com');
    head = await signIn(app, 'sitehead.wh02@example.com');
    reviewer = await signIn(app, 'reviewer@example.com');
    supervisor = await signIn(app, 'ops.supervisor@example.com');

    const create = (body: object) =>
      manager
        .post('/api/sops', { warehouseId: ids.WH03, ownerUserId: ids.owner, ...body })
        .expect(201);
    client = (
      await create({ level: 'CLIENT', clientId: ids.SCC, title: 'Cold room receiving (made-up)' })
    ).body.id;
    general = (await create({ level: 'WAREHOUSE', title: 'Visitor induction (made-up)' })).body.id;
  });

  afterAll(async () => {
    const db = prismaOf(app);
    const sopIds = [client, general].filter(Boolean);
    const inSops = { sopId: { in: sopIds } };
    await cleanNotices(db, sopIds);
    const files = await db.storedFile.findMany({ where: inSops, select: { id: true } });
    const fileIds = new Set(files.map((f) => f.id));
    const versions = await db.sopVersion.findMany({ where: inSops, select: { id: true } });
    const versionIds = new Set(versions.map((v) => v.id));
    const jobs = await db.job.findMany({
      where: { type: { in: ['files.scan', 'files.archive'] } },
    });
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

  describe('Client SOP WH03-SCC', () => {
    it('stage 2 records the agreement reference', async () => {
      await owner.post(`/api/sops/${client}/workflow`, {}).expect(201);
      await draftReady(client);
      const missing = await act(owner, client, complete('ALIGNED'), 400);
      expect(missing.message).toMatch(/Agreement reference/);
      const done = await act(owner, client, complete('ALIGNED', undefined, aligned));
      expect(done.stages[1].task).toMatchObject({ outcome: 'ALIGNED', details: aligned });
      expect(done.stages[3].detailFields).toEqual(['sentOn', 'respondedOn']);
    });

    it('stage 3: reviewers from any team, who then see the SOP; a rejection returns to stage 1', async () => {
      await reviewer.get(`/api/sops/${client}`).expect(404);
      const none = await act(owner, client, complete('APPROVED'), 400);
      expect(none.message).toMatch(/Nominate/);

      const { workflow } = await detail(owner, client);
      await mbd.get(`/api/workflows/${workflow.id}/reviewer-candidates`).expect(403);
      const candidates = (
        await owner.get(`/api/workflows/${workflow.id}/reviewer-candidates`).expect(200)
      ).body as { id: number }[];
      expect(candidates.map((c) => c.id)).toEqual(
        expect.arrayContaining([ids.reviewer, ids.supervisor]),
      );
      expect(candidates.map((c) => c.id)).not.toContain(ids.owner);
      await review(mbd, client, 'reviewers', { userIds: [ids.reviewer] }, 403);
      await review(owner, client, 'reviewers', { userIds: [ids.owner] }, 400);
      await review(owner, client, 'reviewers', { userIds: [ids.reviewer, ids.supervisor] });

      // A-40: the reviewer and an OPS supervisor of another warehouse now see this SOP only.
      const listed = (await reviewer.get('/api/sops').expect(200)).body.items as { id: number }[];
      expect(listed.map((s) => s.id)).toEqual([client]);
      await supervisor.get(`/api/sops/${client}`).expect(200);
      await supervisor.get(`/api/sops/${general}`).expect(404);
      const asReviewer = await detail(reviewer, client);
      expect(asReviewer.workflow.review.myNominationId).not.toBeNull();
      expect(asReviewer.workflow.review.canNominate).toBe(false);

      await review(reviewer, client, 'review', { response: 'REJECTED' }, 400);
      await review(reviewer, client, 'review', {
        response: 'REJECTED',
        comment: 'The cold chain check is missing',
      });
      const waiting = await act(owner, client, complete('REJECTED', 'See the review'), 409);
      expect(waiting.message).toMatch(/Every reviewer/);
      await review(supervisor, client, 'review', { response: 'APPROVED' });
      await act(mbd, client, complete('REJECTED', 'x'), 403);
      const returned = await act(owner, client, complete('REJECTED', 'Add the cold chain check'));
      expect(returned).toMatchObject({ currentStageNo: 1, draftCode: 'WH03-SCC-V1-D2' });
      // C-06: the comments of draft 1 stay visible on draft 2.
      const byAnswer = returned.reviews
        .map((r) => [r.draftNo, r.response])
        .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
      expect(byAnswer).toEqual([
        [1, 'APPROVED'],
        [1, 'REJECTED'],
      ]);
      await review(reviewer, client, 'review', { response: 'APPROVED' }, 409);
    });

    it('stage 3 on draft 2: a reviewer is removed with a reason, or their outside answer is recorded (B-25)', async () => {
      await draftReady(client);
      await act(owner, client, complete('ALIGNED', undefined, aligned));
      const nominated = await review(owner, client, 'reviewers', {
        userIds: [ids.reviewer, ids.supervisor],
      });
      const onDraft2 = (userId: number) =>
        nominated.reviews.find((r) => r.draftNo === 2 && r.reviewer.id === userId)!;
      const supervisorReview = onDraft2(ids.supervisor);
      const reviewerReview = onDraft2(ids.reviewer);

      const remove = `reviewers/${supervisorReview.id}/remove`;
      await review(owner, client, remove, {}, 400);
      await review(owner, client, remove, { reason: 'On leave until December' });
      const removed = await prismaOf(app).reviewerNomination.findUniqueOrThrow({
        where: { id: supervisorReview.id },
      });
      expect(removed.removedReason).toBe('On leave until December');

      const outside = `reviewers/${reviewerReview.id}/outside-review`;
      const answer = { response: 'APPROVED', note: 'Approved by e-mail on the 18th' };
      await review(mbd, client, outside, answer, 403);
      await review(owner, client, outside, { response: 'APPROVED' }, 400);
      const recorded = await review(owner, client, outside, answer);
      const row = recorded.reviews.find((r) => r.id === reviewerReview.id) as Review & {
        recordedBy: string | null;
      };
      expect(row).toMatchObject({ response: 'APPROVED', comment: answer.note });
      expect(row.recordedBy).not.toBeNull();
      await review(owner, client, outside, answer, 409);
      await review(
        owner,
        client,
        `reviewers/${reviewerReview.id}/remove`,
        { reason: 'x'.repeat(5) },
        409,
      );

      const concluded = await act(owner, client, complete('APPROVED'));
      expect(concluded.currentStageNo).toBe(4);
      const actions = (await detail(owner, client)).history.map((h) => h.action);
      expect(actions).toEqual(expect.arrayContaining(['REVIEW_RECORDED_OUTSIDE']));
    });

    it('stage 4: the MBD owner records the dates; a client change request returns to stage 1', async () => {
      const dates = { sentOn: TODAY, respondedOn: TODAY };
      await act(owner, client, complete('CHANGES_REQUESTED', 'x', dates), 403);
      await act(mbd, client, complete('CHANGES_REQUESTED', 'Add the night shift', {}), 400);
      const returned = await act(
        mbd,
        client,
        complete('CHANGES_REQUESTED', 'Add the night shift', dates),
      );
      expect(returned).toMatchObject({ currentStageNo: 1, draftCode: 'WH03-SCC-V1-D3' });
      const task = await prismaOf(app).stageTask.findFirstOrThrow({
        where: { workflowId: returned.id, stageNo: 4, draftNo: 2 },
      });
      expect(task).toMatchObject({ status: 'REWORK_REQUIRED', details: dates });

      await draftReady(client);
      await act(owner, client, complete('ALIGNED', undefined, aligned));
      await approvedReview(client);
      await act(mbd, client, complete('CONFIRMED', undefined, dates), 400);
      await stageFile(mbd, client, 'Client e-mail.pdf').then((r) => expect(r.status).toBe(201));
      const backwards = await act(
        mbd,
        client,
        complete('CONFIRMED', undefined, { sentOn: TODAY, respondedOn: '2026-01-01' }),
        400,
      );
      expect(backwards.message).toMatch(/before/);
      await act(mbd, client, complete('CONFIRMED', undefined, dates));
    });

    it('stage 5: the Site Head acknowledges with a name and date, and may add a signature (C-04)', async () => {
      const wrong = await stageFile(owner, client, 'sig.png', { purpose: 'SIGNATURE' }, PNG);
      expect(wrong.status).toBe(403);
      const pdf = await stageFile(head, client, 'sig.pdf', { purpose: 'SIGNATURE' });
      expect(pdf.status).toBe(400);
      const signature = await stageFile(
        head,
        client,
        'signature.png',
        { purpose: 'SIGNATURE' },
        PNG,
      );
      expect(signature.status).toBe(201);
      expect(signature.body).toMatchObject({ kind: 'SIGNATURE', stageNo: 5 });
      await prismaOf(app).storedFile.update({
        where: { id: signature.body.id },
        data: { scanStatus: 'SKIPPED' },
      });
      const files = `/api/sops/${client}/files/${signature.body.id}`;
      const refused = await owner.get(`${files}/download`).expect(403);
      expect(refused.body.message).toMatch(/cannot be downloaded/);
      await head.get(`${files}/download`).expect(403);
      const shown = await owner.get(`${files}/view`).responseType('blob').expect(200);
      expect(shown.headers['content-type']).toContain('image/png');
      expect(shown.headers['content-disposition']).toMatch(/^inline;/);

      const ack = { acknowledgedName: 'Test Site Head WH03', acknowledgedOn: TODAY };
      await act(head, client, complete('ACKNOWLEDGED', 'Briefed the team', {}), 400);
      const done = await act(head, client, complete('ACKNOWLEDGED', 'Briefed the team', ack));
      expect(done.stages[4].task?.details).toEqual(ack);
    });

    it('stages 6 and 7: publish, then the addendum reference, date and file complete the version', async () => {
      await stageFile(owner, client, 'too-early.pdf', { purpose: 'SIGNATURE' }).then((r) =>
        expect(r.status).toBe(409),
      );
      await act(owner, client, complete('PUBLISHED'));
      const addendum = { addendumReference: 'SCC-ADD-07', addendumDate: TODAY };
      const noFile = await act(mbd, client, complete('ADDENDUM_UPDATED', undefined, addendum), 400);
      expect(noFile.message).toMatch(/addendum file/);
      const file = await stageFile(mbd, client, 'Addendum 7.pdf');
      expect(file.body).toMatchObject({ kind: 'ADDENDUM', stageNo: 7 });
      const done = await act(mbd, client, complete('ADDENDUM_UPDATED', undefined, addendum));
      expect(done).toMatchObject({ status: 'COMPLETED', currentStageNo: null });

      const after = await detail(owner, client);
      expect(after.versions[0]).toMatchObject({
        code: 'WH03-SCC-V1',
        documentStatus: 'ACTIVE',
        addendumPending: false,
      });
      expect(after.history.map((h) => h.action)).toEqual(
        expect.arrayContaining([
          'REVIEWER_NOMINATED',
          'REVIEWER_REMOVED',
          'REVIEW_SUBMITTED',
          'VERSION_PUBLISHED',
        ]),
      );
    });
  });

  describe('General SOP WH03-General', () => {
    it('attaches a reference file at stage 2 (A-09) and is published after the acknowledgement', async () => {
      await owner.post(`/api/sops/${general}/workflow`, {}).expect(201);
      await draftReady(general);
      const noFile = await act(owner, general, complete('ALIGNED'), 400);
      expect(noFile.message).toMatch(/reference file/);
      const reference = await stageFile(owner, general, 'Safety standard.pdf');
      expect(reference.body).toMatchObject({ kind: 'REFERENCE', stageNo: 2 });
      await act(owner, general, complete('ALIGNED'));
      await approvedReview(general);

      const ack = { acknowledgedName: 'Test Site Head WH03', acknowledgedOn: TODAY };
      await act(head, general, complete('ACKNOWLEDGED', 'Read at the toolbox talk', ack));
      const done = await act(owner, general, complete('PUBLISHED'));
      expect(done).toMatchObject({ status: 'COMPLETED' });
      expect(done.stages.map((s) => [s.stageNo, s.task?.status])).toEqual([
        [1, 'COMPLETED'],
        [2, 'COMPLETED'],
        [3, 'COMPLETED'],
        [5, 'COMPLETED'],
        [6, 'COMPLETED'],
      ]);
      const after = await detail(owner, general);
      expect(after.versions[0]).toMatchObject({ documentStatus: 'ACTIVE', addendumPending: false });
    });
  });
});

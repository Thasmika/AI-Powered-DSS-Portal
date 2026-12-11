import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@dss/db';
import { notify, noticeRouting, sopLink } from '@dss/server';
import {
  type Actor,
  type AssigneeCandidate,
  actionNeedsReason,
  availableActions,
  applyAction,
  buildSnapshot,
  draftCode,
  type FileKind,
  JOB_TYPES,
  type MachineContext,
  type MachineError,
  type MachineResult,
  MAX_REVIEWERS,
  type NominateReviewersRequest,
  type OutsideReviewRequest,
  noticeDate,
  outcomeLabel,
  PERMISSIONS,
  type ReassignTaskRequest,
  type RemoveReviewerRequest,
  REVIEW_AUDIT_ACTIONS,
  REVIEW_RESPONSE_LABELS,
  type ReviewerCandidate,
  reviewGuard,
  type ReviewResponseRequest,
  ROLE_KEYS,
  SETTING_KEYS,
  slaIndicator,
  type StageDetails,
  type StageKey,
  stageDetailFields,
  stageTeamsFor,
  type StartWorkflowRequest,
  startWorkflow,
  TASK_AUDIT_ACTIONS,
  taskNoticeKey,
  versionCode,
  WORKFLOW_ACTION_LABELS,
  WORKFLOW_AUDIT_ACTIONS,
  WORKFLOW_KEYS,
  type WorkflowActionRequest,
  workflowKeyFor,
  type WorkflowSnapshot,
  type WorkflowState,
  type WorkflowView,
} from '@dss/shared';
import { sopScope } from '../access/access.service.js';
import { AuditService, type Db } from '../audit/audit.service.js';
import { CalendarService } from '../calendar/calendar.service.js';
import type { Caller } from '../common/caller.js';
import type { ClientInfo } from '../common/client-info.js';
import { isUniqueViolation, withTransactionRetry } from '../common/prisma-errors.js';
import { PrismaService } from '../database/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { snapshotOf, stageKeyIn, stageOf, taskData, workflowState } from './workflow-state.js';

/** What the workflow needs to know about its SOP: owner, MBD owner and Site Head. */
const sopSelect = {
  id: true,
  code: true,
  title: true,
  level: true,
  ownerUserId: true,
  warehouseId: true,
  clientId: true,
  currentActiveVersionId: true,
  warehouse: { select: { code: true, siteHeadUserId: true } },
  client: { select: { code: true, mbdOwnerUserId: true } },
} satisfies Prisma.SopSelect;

export type WorkflowSop = Prisma.SopGetPayload<{ select: typeof sopSelect }>;

type WorkflowRow = Prisma.WorkflowGetPayload<{
  include: { tasks: true; version: { select: { code: true; versionNo: true } } };
}>;

/** Where a stage file goes: the current stage task of a running workflow. */
export interface StageFileTarget {
  sopId: number;
  versionId: number;
  draftId: number | null;
  stageTaskId: number;
  stageKey: StageKey;
  kind: FileKind;
}

const STALE =
  'Someone else changed this workflow while you were looking at it. Reload the page and try again';

const NO_FACTS: MachineContext['facts'] = {
  draftHasDocument: false,
  evidenceStages: [],
  reviews: { nominated: 0, responded: 0, actorIsReviewer: false },
};

const workflowInclude = {
  tasks: true,
  version: { select: { code: true, versionNo: true } },
} satisfies Prisma.WorkflowInclude;

function httpError(error: MachineError): Error {
  switch (error.kind) {
    case 'FORBIDDEN':
      return new ForbiddenException(error.message);
    case 'CONFLICT':
      return new ConflictException(error.message);
    case 'INVALID':
      return new BadRequestException(error.message);
  }
}

export function isManager(caller: Caller): boolean {
  return caller.roles.includes(ROLE_KEYS.DSS_MANAGER) || caller.roles.includes(ROLE_KEYS.ADMIN);
}

/**
 * The workflow engine around the pure machine in @dss/shared (Step 6).
 * Every action runs in one transaction that first claims the workflow by its rowVersion,
 * so two people acting at the same moment cannot both succeed (A-25): the second gets 409.
 */
@Injectable()
export class WorkflowsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly calendar: CalendarService,
  ) {}

  private async findSop(caller: Caller, sopId: number): Promise<WorkflowSop> {
    const sop = await this.prisma.client.sop.findFirst({
      where: { AND: [{ id: sopId }, sopScope(caller)] },
      select: sopSelect,
    });
    if (!sop) throw new NotFoundException('SOP not found');
    return sop;
  }

  /** A workflow the caller may see, with its SOP. Out of scope answers 404. */
  private async findWorkflow(caller: Caller, workflowId: number) {
    const row = await this.prisma.client.workflow.findUnique({
      where: { id: workflowId },
      select: { sopId: true },
    });
    if (!row) throw new NotFoundException('Workflow not found');
    const sop = await this.prisma.client.sop.findFirst({
      where: { AND: [{ id: row.sopId }, sopScope(caller)] },
      select: sopSelect,
    });
    if (!sop) throw new NotFoundException('Workflow not found');
    return sop;
  }

  actorFor(caller: Caller, sop: WorkflowSop): Actor {
    return {
      userId: caller.id,
      teams: stageTeamsFor({
        roles: caller.roles,
        teamKey: caller.team.key,
        isClientMbdOwner: sop.client?.mbdOwnerUserId === caller.id,
        isWarehouseSiteHead: caller.siteHeadOf.some((w) => w.id === sop.warehouseId),
      }),
      isManager: isManager(caller),
      isSopOwner: sop.ownerUserId === caller.id,
    };
  }

  private async contextFor(
    caller: Caller,
    sop: WorkflowSop,
    snapshot: WorkflowSnapshot,
    now: Date,
    facts: MachineContext['facts'] = NO_FACTS,
  ): Promise<MachineContext> {
    return {
      snapshot,
      now,
      calendar: { holidays: await this.calendar.holidaySet() },
      actor: this.actorFor(caller, sop),
      facts,
      assignees: {
        DSS: sop.ownerUserId,
        MBD: sop.client?.mbdOwnerUserId ?? null,
        OPS: sop.warehouse.siteHeadUserId,
      },
    };
  }

  /**
   * What the machine checks besides the state: the draft document, the evidence of each
   * stage and the stage 3 reviewers of the current draft.
   */
  private async factsFor(
    tx: Db,
    workflow: WorkflowRow,
    callerId: number,
  ): Promise<MachineContext['facts']> {
    const notInfected = { scanStatus: { not: 'INFECTED' as const } };
    const reviewStage = snapshotOf(workflow).stages.find((s) => s.key === 'REVIEW');
    const [documents, evidence, nominations] = await Promise.all([
      tx.storedFile.count({
        where: {
          ...notInfected,
          kind: 'SOP_DOCUMENT',
          draft: { versionId: workflow.versionId, draftNo: workflow.draftNo },
        },
      }),
      tx.storedFile.findMany({
        where: {
          ...notInfected,
          stageTask: { workflowId: workflow.id, draftNo: workflow.draftNo },
        },
        select: { stageTask: { select: { stageNo: true } } },
      }),
      reviewStage
        ? tx.reviewerNomination.findMany({
            where: {
              removedAt: null,
              stageTask: {
                workflowId: workflow.id,
                draftNo: workflow.draftNo,
                stageNo: reviewStage.stageNo,
              },
            },
            select: { id: true, reviewerUserId: true, response: true },
          })
        : Promise.resolve([]),
    ]);
    return {
      draftHasDocument: documents > 0,
      evidenceStages: [...new Set(evidence.map((f) => f.stageTask!.stageNo))],
      reviews: {
        nominated: nominations.length,
        responded: nominations.filter((n) => n.response !== null).length,
        actorIsReviewer: nominations.some((n) => n.reviewerUserId === callerId),
      },
    };
  }

  /**
   * Starts the workflow of an SOP (FR-SOP-06). The open first version is used when it has no
   * workflow yet; otherwise a new version starts with draft 1 and needs a reason (BR-03).
   */
  async start(
    caller: Caller,
    sopId: number,
    body: StartWorkflowRequest,
    info: ClientInfo,
  ): Promise<WorkflowView> {
    const sop = await this.findSop(caller, sopId);
    if (!isManager(caller) && sop.ownerUserId !== caller.id) {
      throw new ForbiddenException('Only the SOP owner or the DSS Manager can start the workflow');
    }
    const db = this.prisma.client;
    if (await db.workflow.findUnique({ where: { runningKey: sopId }, select: { id: true } })) {
      throw new ConflictException('A workflow is already running for this SOP');
    }
    const definition = await db.workflowDefinition.findUnique({
      where: { key: workflowKeyFor(sop.level) },
      include: { stages: true },
    });
    if (!definition) throw new Error('Workflow definitions are missing: run pnpm db:seed');
    const awaitingCounts = (await this.settings.getNumber(SETTING_KEYS.SLA_AWAITING_COUNTS)) === 1;
    const snapshot = buildSnapshot(
      {
        key: workflowKeyFor(sop.level),
        version: definition.version,
        stages: definition.stages.map((s) => ({ ...s, key: s.key as StageKey })),
      },
      awaitingCounts,
    );
    const now = new Date();
    const ctx = await this.contextFor(caller, sop, snapshot, now);

    try {
      await withTransactionRetry(() =>
        db.$transaction(async (tx) => {
          const open = await tx.sopVersion.findFirst({
            where: { sopId, openKey: { not: null } },
            include: {
              workflow: { select: { id: true } },
              drafts: { orderBy: { draftNo: 'desc' }, take: 1 },
            },
          });
          let version: { id: number; code: string; versionNo: number };
          let draftNo: number;
          let newVersion = false;
          if (open && !open.workflow) {
            version = open;
            draftNo = open.drafts[0]?.draftNo ?? 1;
            if (!open.drafts[0]) {
              await tx.sopDraft.create({
                data: {
                  versionId: open.id,
                  draftNo: 1,
                  code: draftCode(sop.code, open.versionNo, 1),
                  createdById: caller.id,
                },
              });
            }
          } else if (open) {
            throw new ConflictException('The open version already has a workflow');
          } else {
            if (sop.currentActiveVersionId !== null && !body.reason) {
              throw new BadRequestException({
                message: 'Choose why a new version is needed',
                issues: [{ field: 'reason', message: 'Choose why a new version is needed' }],
              });
            }
            const latest = await tx.sopVersion.aggregate({
              where: { sopId },
              _max: { versionNo: true },
            });
            const versionNo = (latest._max.versionNo ?? 0) + 1;
            version = await tx.sopVersion.create({
              data: {
                sopId,
                versionNo,
                code: versionCode(sop.code, versionNo),
                reason: body.reason ?? 'NEW_SOP',
                reasonNote: body.reasonNote || null,
                openKey: sopId,
                createdById: caller.id,
              },
            });
            await tx.sopDraft.create({
              data: {
                versionId: version.id,
                draftNo: 1,
                code: draftCode(sop.code, versionNo, 1),
                createdById: caller.id,
              },
            });
            draftNo = 1;
            newVersion = true;
          }

          const started = startWorkflow(draftNo, ctx);
          const workItem = await tx.workItem.create({
            data: {
              moduleId: definition.moduleId,
              itemType: 'SOP_WORKFLOW',
              referenceCode: version.code,
              title: `${sop.code}: ${sop.title}`.slice(0, 255),
              status: 'IN_PROGRESS',
              warehouseId: sop.warehouseId,
              clientId: sop.clientId,
            },
          });
          const created = await tx.workflow.create({
            data: {
              sopId,
              versionId: version.id,
              definitionId: definition.id,
              snapshot: snapshot as unknown as Prisma.InputJsonValue,
              runningKey: sopId,
              currentStageNo: started.state.currentStageNo,
              draftNo,
              workItemId: workItem.id,
              startedById: caller.id,
              startedAt: now,
            },
            include: { tasks: true, version: { select: { code: true, versionNo: true } } },
          });
          await this.persist(tx, created, sop, started, caller, now, info, {
            newVersion,
            definitionVersion: definition.version,
          });
        }),
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('A workflow is already running for this SOP');
      }
      throw error;
    }
    return (await this.viewForSop(caller, sopId))!;
  }

  /** One workflow action (FR-SOP-07 to FR-SOP-15). The body names the rowVersion it saw. */
  async act(
    caller: Caller,
    workflowId: number,
    body: WorkflowActionRequest,
    info: ClientInfo,
  ): Promise<WorkflowView> {
    const sop = await this.findWorkflow(caller, workflowId);
    const now = new Date();
    const { rowVersion, ...action } = body;
    const db = this.prisma.client;
    await withTransactionRetry(() =>
      db.$transaction(
        async (tx) => {
          // The claim comes first: it takes the row lock, so a second action on the same
          // workflow waits here and then finds the rowVersion already moved on.
          const claimed = await tx.workflow.updateMany({
            where: { id: workflowId, rowVersion },
            data: { rowVersion: { increment: 1 } },
          });
          if (claimed.count === 0) throw new ConflictException(STALE);
          const workflow = await tx.workflow.findUniqueOrThrow({
            where: { id: workflowId },
            include: { tasks: true, version: { select: { code: true, versionNo: true } } },
          });
          const snapshot = snapshotOf(workflow);
          const ctx = await this.contextFor(
            caller,
            sop,
            snapshot,
            now,
            await this.factsFor(tx, workflow, caller.id),
          );
          const result = applyAction(workflowState(workflow), action, ctx);
          if (!result.ok) throw httpError(result);
          await this.persist(tx, workflow, sop, result, caller, now, info);
        },
        { timeout: 15_000, maxWait: 5_000 },
      ),
    );
    return (await this.viewForSop(caller, sop.id))!;
  }

  /** Who may be nominated as a reviewer: any active user except the SOP owner (B-15). */
  async reviewerCandidates(caller: Caller, workflowId: number): Promise<ReviewerCandidate[]> {
    const sop = await this.findWorkflow(caller, workflowId);
    if (sop.ownerUserId !== caller.id && !isManager(caller)) {
      throw new ForbiddenException('Only the SOP owner or the DSS Manager nominates reviewers');
    }
    const users = await this.prisma.client.user.findMany({
      where: { isActive: true, id: { not: sop.ownerUserId } },
      select: { id: true, fullName: true, email: true, team: { select: { name: true } } },
      orderBy: { fullName: 'asc' },
    });
    return users.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      team: u.team.name,
    }));
  }

  /** Stage 3: the SOP owner or the DSS Manager nominates reviewers for the current draft. */
  async nominateReviewers(
    caller: Caller,
    workflowId: number,
    body: NominateReviewersRequest,
    info: ClientInfo,
  ): Promise<WorkflowView> {
    return this.reviewChange(
      caller,
      workflowId,
      body.rowVersion,
      'NOMINATE',
      info,
      async (tx, c) => {
        const ids = [...new Set(body.userIds)];
        const users = await tx.user.findMany({
          where: { id: { in: ids }, isActive: true },
          select: { id: true, fullName: true },
        });
        if (users.length !== ids.length) {
          throw new BadRequestException('Choose active users only');
        }
        if (ids.includes(c.sop.ownerUserId)) {
          throw new BadRequestException('The SOP owner cannot review their own SOP');
        }
        const existing = await tx.reviewerNomination.findMany({
          where: { stageTaskId: c.taskId },
          select: { reviewerUserId: true, removedAt: true },
        });
        const active = new Set(existing.filter((e) => !e.removedAt).map((e) => e.reviewerUserId));
        const added = users.filter((u) => !active.has(u.id));
        if (added.length === 0) throw new ConflictException('These people are already reviewers');
        if (active.size + added.length > MAX_REVIEWERS) {
          throw new BadRequestException(`A draft can have at most ${MAX_REVIEWERS} reviewers`);
        }
        for (const user of added) {
          const fresh = {
            nominatedById: caller.id,
            nominatedAt: c.now,
            response: null,
            comment: null,
            respondedAt: null,
            removedAt: null,
            removedById: null,
          };
          await tx.reviewerNomination.upsert({
            where: {
              stageTaskId_reviewerUserId: { stageTaskId: c.taskId, reviewerUserId: user.id },
            },
            create: { sopId: c.sop.id, stageTaskId: c.taskId, reviewerUserId: user.id, ...fresh },
            update: fresh,
          });
        }
        const task = await tx.stageTask.findUniqueOrThrow({
          where: { id: c.taskId },
          select: { dueAt: true },
        });
        await notify(tx, {
          kind: 'REVIEW_REQUESTED',
          recipients: added.map((u) => u.id),
          keyFor: (userId) => `review:${c.taskId}:${userId}:${c.now.getTime()}`,
          values: {
            sopCode: c.sop.code,
            sopTitle: c.sop.title,
            actorName: caller.fullName,
            dueDate: noticeDate(task.dueAt),
          },
          link: sopLink(c.sop.id),
        });
        const names = added.map((u) => u.fullName);
        return {
          action: REVIEW_AUDIT_ACTIONS.NOMINATED,
          reason: names.join(', '),
          audit: { reviewers: names },
        };
      },
    );
  }

  /** Removes a reviewer who has not responded yet, for example someone on leave. */
  async removeReviewer(
    caller: Caller,
    workflowId: number,
    nominationId: number,
    body: RemoveReviewerRequest,
    info: ClientInfo,
  ): Promise<WorkflowView> {
    return this.reviewChange(
      caller,
      workflowId,
      body.rowVersion,
      'NOMINATE',
      info,
      async (tx, c) => {
        const nomination = await tx.reviewerNomination.findFirst({
          where: { id: nominationId, stageTaskId: c.taskId, removedAt: null },
          include: { reviewer: { select: { fullName: true } } },
        });
        if (!nomination) throw new NotFoundException('Reviewer not found on this draft');
        if (nomination.response) {
          throw new ConflictException('A reviewer who has responded cannot be removed');
        }
        await tx.reviewerNomination.update({
          where: { id: nomination.id },
          data: { removedAt: c.now, removedById: caller.id, removedReason: body.reason },
        });
        return {
          action: REVIEW_AUDIT_ACTIONS.REMOVED,
          reason: `: `,
          audit: { reviewer: nomination.reviewer.fullName, reason: body.reason },
        };
      },
    );
  }

  /**
   * Records the answer a reviewer gave outside the system, so the review can be concluded
   * (B-25). Only for a reviewer who has not answered here; the note says where it came from.
   */
  async recordOutsideReview(
    caller: Caller,
    workflowId: number,
    nominationId: number,
    body: OutsideReviewRequest,
    info: ClientInfo,
  ): Promise<WorkflowView> {
    return this.reviewChange(
      caller,
      workflowId,
      body.rowVersion,
      'NOMINATE',
      info,
      async (tx, c) => {
        const nomination = await tx.reviewerNomination.findFirst({
          where: { id: nominationId, stageTaskId: c.taskId, removedAt: null },
          include: { reviewer: { select: { fullName: true } } },
        });
        if (!nomination) throw new NotFoundException('Reviewer not found on this draft');
        if (nomination.response) {
          throw new ConflictException('This reviewer has already answered');
        }
        await tx.reviewerNomination.update({
          where: { id: nomination.id },
          data: {
            response: body.response,
            comment: body.note,
            respondedAt: c.now,
            recordedById: caller.id,
          },
        });
        const label = REVIEW_RESPONSE_LABELS[body.response];
        return {
          action: REVIEW_AUDIT_ACTIONS.RECORDED_OUTSIDE,
          outcome: body.response,
          reason: `: `,
          audit: { reviewer: nomination.reviewer.fullName, response: label, note: body.note },
        };
      },
    );
  }

  /** A nominated reviewer approves, approves with changes or rejects; they may change it until the conclusion. */
  async respondToReview(
    caller: Caller,
    workflowId: number,
    body: ReviewResponseRequest,
    info: ClientInfo,
  ): Promise<WorkflowView> {
    return this.reviewChange(
      caller,
      workflowId,
      body.rowVersion,
      'RESPOND',
      info,
      async (tx, c) => {
        const comment = body.comment || null;
        await tx.reviewerNomination.update({
          where: {
            stageTaskId_reviewerUserId: { stageTaskId: c.taskId, reviewerUserId: caller.id },
          },
          data: { response: body.response, comment, respondedAt: c.now, recordedById: null },
        });
        return {
          action: REVIEW_AUDIT_ACTIONS.RESPONDED,
          outcome: body.response,
          reason: comment,
          audit: { response: REVIEW_RESPONSE_LABELS[body.response], comment },
        };
      },
    );
  }

  /**
   * One change to the stage 3 reviewers. It claims the workflow like an action, so it cannot
   * cross a conclusion recorded at the same moment, and writes the history and audit rows.
   */
  private async reviewChange(
    caller: Caller,
    workflowId: number,
    rowVersion: number,
    operation: 'NOMINATE' | 'RESPOND',
    info: ClientInfo,
    change: (
      tx: Prisma.TransactionClient,
      c: { sop: WorkflowSop; taskId: number; now: Date },
    ) => Promise<{
      action: string;
      outcome?: string;
      reason: string | null;
      audit: Record<string, unknown>;
    }>,
  ): Promise<WorkflowView> {
    const sop = await this.findWorkflow(caller, workflowId);
    const now = new Date();
    await withTransactionRetry(() =>
      this.prisma.client.$transaction(
        async (tx) => {
          const claimed = await tx.workflow.updateMany({
            where: { id: workflowId, rowVersion },
            data: { rowVersion: { increment: 1 } },
          });
          if (claimed.count === 0) throw new ConflictException(STALE);
          const workflow = await tx.workflow.findUniqueOrThrow({
            where: { id: workflowId },
            include: workflowInclude,
          });
          const ctx = await this.contextFor(
            caller,
            sop,
            snapshotOf(workflow),
            now,
            await this.factsFor(tx, workflow, caller.id),
          );
          const blocked = reviewGuard(workflowState(workflow), operation, ctx);
          if (blocked) throw httpError(blocked);
          const task = workflow.tasks.find(
            (t) => t.stageNo === workflow.currentStageNo && t.draftNo === workflow.draftNo,
          )!;
          const done = await change(tx, { sop, taskId: task.id, now });
          await tx.stageEvent.create({
            data: {
              workflowId,
              stageTaskId: task.id,
              stageNo: task.stageNo,
              draftNo: task.draftNo,
              action: done.action,
              fromStatus: task.status,
              toStatus: task.status,
              outcome: done.outcome ?? null,
              reason: done.reason,
              actorUserId: caller.id,
              occurredAt: now,
            },
          });
          await tx.sop.update({ where: { id: sop.id }, data: { updatedAt: now } });
          await this.audit.record(
            {
              actorUserId: caller.id,
              action: done.action,
              entityType: 'Sop',
              entityId: sop.id,
              after: {
                workflowId,
                version: workflow.version.code,
                draft: draftCode(sop.code, workflow.version.versionNo, workflow.draftNo),
                ...done.audit,
              },
              ipAddress: info.ipAddress,
            },
            tx,
          );
        },
        { timeout: 15_000, maxWait: 5_000 },
      ),
    );
    return (await this.viewForSop(caller, sop.id))!;
  }

  /** Saves what the machine decided: tasks, intervals, the event, effects, work item and audit. */
  private async persist(
    tx: Prisma.TransactionClient,
    workflow: WorkflowRow,
    sop: WorkflowSop,
    result: Extract<MachineResult, { ok: true }>,
    caller: Caller,
    now: Date,
    info: ClientInfo,
    start?: { newVersion: boolean; definitionVersion: number },
  ): Promise<void> {
    const snapshot = snapshotOf(workflow);
    const { state, event } = result;
    const taskIds = new Map<string, number>();
    const keyOf = (stageNo: number, draftNo: number) => `${stageNo}:${draftNo}`;

    for (const task of result.touched) {
      const stage = stageOf(snapshot, task.stageNo)!;
      const data = taskData(task);
      const row = await tx.stageTask.upsert({
        where: {
          workflowId_stageNo_draftNo: {
            workflowId: workflow.id,
            stageNo: task.stageNo,
            draftNo: task.draftNo,
          },
        },
        create: { workflowId: workflow.id, teamKey: stage.teamKey, ...data },
        update: { ...data, rowVersion: { increment: 1 } },
        select: { id: true },
      });
      taskIds.set(keyOf(task.stageNo, task.draftNo), row.id);
    }
    const taskIdOf = async (stageNo: number, draftNo: number): Promise<number> => {
      const known = taskIds.get(keyOf(stageNo, draftNo));
      if (known) return known;
      const row = await tx.stageTask.findUniqueOrThrow({
        where: { workflowId_stageNo_draftNo: { workflowId: workflow.id, stageNo, draftNo } },
        select: { id: true },
      });
      return row.id;
    };

    let published: { previous: string | null } | null = null;
    for (const effect of result.effects) {
      switch (effect.type) {
        case 'INTERVAL_OPEN':
          await tx.stageInterval.create({
            data: {
              stageTaskId: await taskIdOf(effect.stageNo, effect.draftNo),
              kind: effect.kind,
              startedAt: now,
              reason: effect.reason,
              startedById: caller.id,
            },
          });
          break;
        case 'INTERVAL_CLOSE':
          await tx.stageInterval.updateMany({
            where: {
              stageTaskId: await taskIdOf(effect.stageNo, effect.draftNo),
              kind: effect.kind,
              endedAt: null,
            },
            data: { endedAt: now, endedById: caller.id },
          });
          break;
        case 'NEW_DRAFT':
          await tx.sopDraft.create({
            data: {
              versionId: workflow.versionId,
              draftNo: effect.draftNo,
              code: draftCode(sop.code, workflow.version.versionNo, effect.draftNo),
              createdById: caller.id,
            },
          });
          break;
        case 'DOCUMENT_STATUS':
          await tx.sopVersion.updateMany({
            where: { id: workflow.versionId, documentStatus: { in: ['DRAFT', 'IN_APPROVAL'] } },
            data: { documentStatus: effect.status },
          });
          break;
        case 'PUBLISH':
          published = await this.publish(tx, workflow, sop, snapshot, now);
          break;
        case 'CANCELLED':
          await tx.sopVersion.update({
            where: { id: workflow.versionId },
            data: { documentStatus: 'CANCELLED', openKey: null },
          });
          break;
        case 'COMPLETED':
          break;
      }
    }
    const closedKey = stageKeyIn(snapshot, event.stageNo);
    if (event.action === 'COMPLETE' && closedKey === 'ADDENDUM') {
      await tx.sopVersion.update({
        where: { id: workflow.versionId },
        data: { addendumPending: false },
      });
    }

    await tx.workflow.update({
      where: { id: workflow.id },
      data: {
        status: state.status,
        runningKey: state.status === 'IN_PROGRESS' ? sop.id : null,
        currentStageNo: state.currentStageNo,
        draftNo: state.draftNo,
        published: state.published,
        cancelRequestedAt: state.cancelRequest ? new Date(state.cancelRequest.at) : null,
        cancelRequestedById: state.cancelRequest?.byUserId ?? null,
        cancelReason: state.cancelRequest?.reason ?? null,
        completedAt: state.status === 'COMPLETED' ? now : undefined,
        cancelledAt: state.status === 'CANCELLED' ? now : undefined,
      },
    });
    await this.syncWorkItem(tx, workflow.workItemId, snapshot, state);
    await tx.stageEvent.create({
      data: {
        workflowId: workflow.id,
        stageTaskId: event.stageNo === null ? null : await taskIdOf(event.stageNo, event.draftNo),
        stageNo: event.stageNo,
        draftNo: event.draftNo,
        action: event.action,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        outcome: event.outcome,
        reason: event.reason,
        actorUserId: caller.id,
        occurredAt: now,
      },
    });
    await tx.sop.update({ where: { id: sop.id }, data: { updatedAt: now } });

    const stage = stageOf(snapshot, event.stageNo);
    await this.audit.record(
      {
        actorUserId: caller.id,
        action: WORKFLOW_AUDIT_ACTIONS[event.action],
        entityType: 'Sop',
        entityId: sop.id,
        after: {
          workflowId: workflow.id,
          version: workflow.version.code,
          draft: draftCode(sop.code, workflow.version.versionNo, event.draftNo),
          stage: stage ? `${stage.stageNo} ${stage.name}` : null,
          from: event.fromStatus,
          to: event.toStatus,
          outcome: stage ? outcomeLabel(stage.key, event.outcome) : event.outcome,
          reason: event.reason,
          ...(start
            ? {
                newVersion: start.newVersion,
                definition: `${snapshot.definitionKey} v${start.definitionVersion}`,
              }
            : {}),
        },
        ipAddress: info.ipAddress,
      },
      tx,
    );
    if (published) {
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'VERSION_PUBLISHED',
          entityType: 'Sop',
          entityId: sop.id,
          after: { version: workflow.version.code, previous: published.previous },
          ipAddress: info.ipAddress,
        },
        tx,
      );
    }

    // Step 8 notices, in the same transaction: a rolled-back action sends nothing.
    const others = (ids: (number | null | undefined)[]) => ids.filter((id) => id !== caller.id);
    const routing = await noticeRouting(tx);
    const base = { sopCode: sop.code, sopTitle: sop.title, actorName: caller.fullName };
    for (const task of result.touched) {
      if (task.status !== 'IN_PROGRESS' || task.startedAt !== now.toISOString()) continue;
      const taskStage = stageOf(snapshot, task.stageNo)!;
      const id = await taskIdOf(task.stageNo, task.draftNo);
      await notify(tx, {
        kind: 'STAGE_STARTED',
        recipients: others([task.assigneeUserId ?? routing.leads[taskStage.teamKey]]),
        keyFor: (userId) =>
          taskNoticeKey({ id, startedAt: task.startedAt }, 'STAGE_STARTED', userId),
        values: { ...base, stageName: taskStage.name, dueDate: noticeDate(task.dueAt) },
        link: sopLink(sop.id),
      });
    }
    if (published) {
      await notify(tx, {
        kind: 'VERSION_ACTIVE',
        recipients: others([
          sop.ownerUserId,
          sop.client?.mbdOwnerUserId,
          sop.warehouse.siteHeadUserId,
        ]),
        keyFor: (userId) => `version:${workflow.versionId}:VERSION_ACTIVE:${userId}`,
        values: { ...base, versionCode: workflow.version.code },
        link: sopLink(sop.id),
      });
    }
  }

  /**
   * BR-02, BR-10, A-07: in one transaction the old Active version becomes Obsolete and the
   * new one Active. The unique activeKey makes a second Active version impossible. Moving
   * the old files to the Obsolete folder is a job, run after this transaction commits.
   */
  private async publish(
    tx: Prisma.TransactionClient,
    workflow: WorkflowRow,
    sop: WorkflowSop,
    snapshot: WorkflowSnapshot,
    now: Date,
  ): Promise<{ previous: string | null }> {
    const previous = await tx.sopVersion.findFirst({
      where: { activeKey: sop.id },
      select: { id: true, code: true },
    });
    if (previous) {
      await tx.sopVersion.update({
        where: { id: previous.id },
        data: { documentStatus: 'OBSOLETE', activeKey: null, supersededById: workflow.versionId },
      });
    }
    await tx.sopVersion.update({
      where: { id: workflow.versionId },
      data: {
        documentStatus: 'ACTIVE',
        activeKey: sop.id,
        openKey: null,
        effectiveAt: now,
        addendumPending: snapshot.stages.some((s) => s.key === 'ADDENDUM'),
      },
    });
    await tx.sop.update({
      where: { id: sop.id },
      data: { currentActiveVersionId: workflow.versionId },
    });
    await tx.job.create({
      data: { type: JOB_TYPES.FILE_ARCHIVE, payload: { versionId: workflow.versionId } },
    });
    return { previous: previous?.code ?? null };
  }

  /** The common work item follows the current stage, for My Tasks and dashboards (PLT-04). */
  private async syncWorkItem(
    tx: Prisma.TransactionClient,
    workItemId: number,
    snapshot: WorkflowSnapshot,
    state: WorkflowState,
  ): Promise<void> {
    const stage = stageOf(snapshot, state.currentStageNo);
    const task = state.tasks.find((t) => t.stageNo === state.currentStageNo);
    await tx.workItem.update({
      where: { id: workItemId },
      data: {
        status: state.status,
        currentStage: stage ? `${stage.stageNo} ${stage.name}` : null,
        dueAt: task?.dueAt ? new Date(task.dueAt) : null,
        teamKey: stage?.teamKey ?? null,
        assigneeUserId: task?.assigneeUserId ?? null,
      },
    });
  }

  /**
   * A stage task the DSS Manager may reassign: the current open stage of a running workflow.
   * MBD and OPS stages belong to the client's MBD owner and the warehouse Site Head (BR-15);
   * those change on the client and warehouse screens, so only DSS stages are reassigned here.
   */
  private async reassignableTask(caller: Caller, stageTaskId: number) {
    const task = await this.prisma.client.stageTask.findUnique({
      where: { id: stageTaskId },
      include: {
        workflow: { select: { id: true, status: true, currentStageNo: true, draftNo: true } },
      },
    });
    if (!task) throw new NotFoundException('Task not found');
    const sop = await this.findWorkflow(caller, task.workflowId);
    const current =
      task.workflow.status === 'IN_PROGRESS' &&
      task.workflow.currentStageNo === task.stageNo &&
      task.workflow.draftNo === task.draftNo &&
      ['IN_PROGRESS', 'AWAITING_INPUT', 'ON_HOLD'].includes(task.status);
    if (!current) throw new ConflictException('Only the current open stage can be reassigned');
    if (task.teamKey !== 'DSS') {
      throw new ConflictException(
        task.teamKey === 'MBD'
          ? "An MBD stage belongs to the client's MBD owner: change the owner on the client"
          : 'An OPS stage belongs to the Site Head: change the Site Head on the warehouse',
      );
    }
    return { task, sop };
  }

  /** People a DSS stage may go to: active DSS members and the DSS Manager (B-14). */
  async assigneeCandidates(caller: Caller, stageTaskId: number): Promise<AssigneeCandidate[]> {
    await this.reassignableTask(caller, stageTaskId);
    return this.prisma.client.user.findMany({
      where: {
        isActive: true,
        team: { key: 'DSS' },
        roles: { some: { role: { key: { in: [ROLE_KEYS.DSS_MEMBER, ROLE_KEYS.DSS_MANAGER] } } } },
      },
      select: { id: true, fullName: true, email: true },
      orderBy: { fullName: 'asc' },
    });
  }

  /** Reassigns the current DSS stage within DSS (B-14). Claims the workflow like an action. */
  async reassign(
    caller: Caller,
    stageTaskId: number,
    body: ReassignTaskRequest,
    info: ClientInfo,
  ): Promise<void> {
    const { task, sop } = await this.reassignableTask(caller, stageTaskId);
    const candidates = await this.assigneeCandidates(caller, stageTaskId);
    const to = candidates.find((c) => c.id === body.assigneeUserId);
    if (!to) throw new BadRequestException('Choose an active DSS member or the DSS Manager');
    if (to.id === task.assigneeUserId) {
      throw new ConflictException('The task is already assigned to this person');
    }
    const now = new Date();
    await withTransactionRetry(() =>
      this.prisma.client.$transaction(
        async (tx) => {
          const claimed = await tx.workflow.updateMany({
            where: { id: task.workflowId, rowVersion: body.rowVersion },
            data: { rowVersion: { increment: 1 } },
          });
          if (claimed.count === 0) throw new ConflictException(STALE);
          const workflow = await tx.workflow.findUniqueOrThrow({
            where: { id: task.workflowId },
            select: { snapshot: true, workItemId: true, version: { select: { code: true } } },
          });
          const from = task.assigneeUserId
            ? await tx.user.findUnique({
                where: { id: task.assigneeUserId },
                select: { fullName: true },
              })
            : null;
          await tx.stageTask.update({
            where: { id: task.id },
            data: { assigneeUserId: to.id, rowVersion: { increment: 1 } },
          });
          await tx.workItem.update({
            where: { id: workflow.workItemId },
            data: { assigneeUserId: to.id },
          });
          await tx.stageEvent.create({
            data: {
              workflowId: task.workflowId,
              stageTaskId: task.id,
              stageNo: task.stageNo,
              draftNo: task.draftNo,
              action: TASK_AUDIT_ACTIONS.REASSIGNED,
              fromStatus: task.status,
              toStatus: task.status,
              reason: `${from?.fullName ?? 'Nobody'} to ${to.fullName}: ${body.reason}`,
              actorUserId: caller.id,
              occurredAt: now,
            },
          });
          await tx.sop.update({ where: { id: sop.id }, data: { updatedAt: now } });
          const stage = stageOf(snapshotOf(workflow), task.stageNo)!;
          await this.audit.record(
            {
              actorUserId: caller.id,
              action: TASK_AUDIT_ACTIONS.REASSIGNED,
              entityType: 'Sop',
              entityId: sop.id,
              before: { assignee: from?.fullName ?? null },
              after: {
                version: workflow.version.code,
                stage: `${stage.stageNo} ${stage.name}`,
                assignee: to.fullName,
                reason: body.reason,
              },
              ipAddress: info.ipAddress,
            },
            tx,
          );
          await notify(tx, {
            kind: 'TASK_REASSIGNED',
            recipients: [to.id].filter((id) => id !== caller.id),
            keyFor: (userId) => `task:${task.id}:REASSIGNED:${userId}:${now.getTime()}`,
            values: {
              sopCode: sop.code,
              sopTitle: sop.title,
              stageName: stage.name,
              dueDate: noticeDate(task.dueAt),
              actorName: caller.fullName,
            },
            link: sopLink(sop.id),
          });
        },
        { timeout: 15_000, maxWait: 5_000 },
      ),
    );
  }

  /**
   * Where a file of the current stage goes. Only its team may add one. The kind follows the
   * stage: the reference file of a General SOP at stage 2 (A-09), the optional signature at
   * stage 5 (C-04), the addendum at stage 7, and evidence everywhere else.
   */
  async stageFileTarget(
    caller: Caller,
    workflowId: number,
    purpose: 'EVIDENCE' | 'SIGNATURE' = 'EVIDENCE',
  ): Promise<StageFileTarget> {
    const sop = await this.findWorkflow(caller, workflowId);
    const workflow = await this.prisma.client.workflow.findUniqueOrThrow({
      where: { id: workflowId },
      include: { tasks: true },
    });
    if (workflow.status !== 'IN_PROGRESS') {
      throw new ConflictException('This workflow has ended');
    }
    const snapshot = snapshotOf(workflow);
    const stage = stageOf(snapshot, workflow.currentStageNo)!;
    if (!this.actorFor(caller, sop).teams.includes(stage.teamKey)) {
      throw new ForbiddenException(`Only the team of stage ${stage.stageNo} can add its evidence`);
    }
    if (purpose === 'SIGNATURE' && stage.key !== 'SITE_ACKNOWLEDGEMENT') {
      throw new ConflictException('A signature belongs to the site acknowledgement');
    }
    const general = snapshot.definitionKey === WORKFLOW_KEYS.SOP_GENERAL;
    const kind: FileKind =
      purpose === 'SIGNATURE'
        ? 'SIGNATURE'
        : stage.key === 'ADDENDUM'
          ? 'ADDENDUM'
          : stage.key === 'VALIDATION' && general
            ? 'REFERENCE'
            : 'EVIDENCE';
    const task = workflow.tasks.find(
      (t) => t.stageNo === stage.stageNo && t.draftNo === workflow.draftNo,
    )!;
    const draft = await this.prisma.client.sopDraft.findUnique({
      where: { versionId_draftNo: { versionId: workflow.versionId, draftNo: workflow.draftNo } },
      select: { id: true },
    });
    return {
      sopId: sop.id,
      versionId: workflow.versionId,
      draftId: draft?.id ?? null,
      stageTaskId: task.id,
      stageKey: stage.key,
      kind,
    };
  }

  /** The stage the SOP document of a running workflow may still change in, or null. */
  async lockedDraftStage(sopId: number): Promise<number | null> {
    const running = await this.prisma.client.workflow.findUnique({
      where: { runningKey: sopId },
      select: { currentStageNo: true, snapshot: true, published: true },
    });
    if (!running || running.currentStageNo === null) return null;
    const first = snapshotOf(running).stages[0].stageNo;
    return running.currentStageNo === first ? null : running.currentStageNo;
  }

  /** The latest workflow of an SOP for the detail page, with the actions this person may take. */
  async viewForSop(caller: Caller, sopId: number): Promise<WorkflowView | null> {
    const db = this.prisma.client;
    const workflow = await db.workflow.findFirst({
      where: { sopId },
      orderBy: { id: 'desc' },
      include: {
        tasks: {
          include: {
            assignee: { select: { id: true, fullName: true } },
            completedBy: { select: { fullName: true } },
          },
        },
        version: { select: { code: true, versionNo: true, reason: true } },
        startedBy: { select: { fullName: true } },
        cancelRequestedBy: { select: { fullName: true } },
        events: {
          include: { actor: { select: { fullName: true } } },
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          take: 300,
        },
      },
    });
    if (!workflow) return null;
    const sop = await db.sop.findUniqueOrThrow({ where: { id: sopId }, select: sopSelect });
    const snapshot = snapshotOf(workflow);
    const general = snapshot.definitionKey === WORKFLOW_KEYS.SOP_GENERAL;
    const now = new Date();
    const facts = await this.factsFor(db, workflow, caller.id);
    const ctx = await this.contextFor(caller, sop, snapshot, now, facts);
    const dueSoonDays = await this.settings.getNumber(SETTING_KEYS.SLA_DUE_SOON_DAYS);
    const state = workflowState(workflow);
    const canAct = caller.permissions.includes(PERMISSIONS.SOPS_VIEW);
    const nominations = await db.reviewerNomination.findMany({
      where: { removedAt: null, stageTask: { workflowId: workflow.id } },
      include: {
        reviewer: { select: { id: true, fullName: true, team: { select: { name: true } } } },
        nominatedBy: { select: { fullName: true } },
        recordedBy: { select: { fullName: true } },
        stageTask: { select: { draftNo: true } },
      },
      orderBy: [{ stageTask: { draftNo: 'desc' } }, { id: 'asc' }],
    });
    const mine = nominations.find(
      (n) => n.reviewerUserId === caller.id && n.stageTask.draftNo === workflow.draftNo,
    );

    return {
      id: workflow.id,
      status: workflow.status,
      versionCode: workflow.version.code,
      reason: workflow.version.reason,
      draftNo: workflow.draftNo,
      draftCode: draftCode(sop.code, workflow.version.versionNo, workflow.draftNo),
      currentStageNo: workflow.currentStageNo,
      published: workflow.published,
      rowVersion: workflow.rowVersion,
      definition: { key: snapshot.definitionKey, version: snapshot.definitionVersion },
      startedAt: workflow.startedAt.toISOString(),
      startedBy: workflow.startedBy.fullName,
      completedAt: workflow.completedAt?.toISOString() ?? null,
      cancelledAt: workflow.cancelledAt?.toISOString() ?? null,
      cancelRequest:
        workflow.cancelRequestedAt && workflow.cancelRequestedBy
          ? {
              reason: workflow.cancelReason ?? '',
              by: workflow.cancelRequestedBy.fullName,
              at: workflow.cancelRequestedAt.toISOString(),
            }
          : null,
      stages: snapshot.stages.map((stage) => {
        const task = workflow.tasks.find(
          (t) => t.stageNo === stage.stageNo && t.draftNo === workflow.draftNo,
        );
        return {
          stageNo: stage.stageNo,
          key: stage.key,
          name: stage.name,
          teamKey: stage.teamKey,
          slaDays: stage.slaDays,
          evidence: stage.evidence,
          detailFields: stageDetailFields(stage.key, general),
          task: task
            ? {
                draftNo: task.draftNo,
                status: task.status,
                assignee: task.assignee,
                startedAt: task.startedAt?.toISOString() ?? null,
                dueAt: task.dueAt?.toISOString() ?? null,
                completedAt: task.completedAt?.toISOString() ?? null,
                completedBy: task.completedBy?.fullName ?? null,
                outcome: task.outcome,
                outcomeLabel: outcomeLabel(stage.key, task.outcome),
                comment: task.comment,
                details: (task.details as StageDetails | null) ?? null,
                holdSeconds: task.holdSeconds,
                awaitingSeconds: task.awaitingSeconds,
                sla: slaIndicator(
                  { ...task, dueAt: task.dueAt?.toISOString() ?? null },
                  now,
                  dueSoonDays,
                  ctx.calendar,
                ),
              }
            : null,
        };
      }),
      history: workflow.events.map((e) => {
        const stage = stageOf(snapshot, e.stageNo);
        return {
          id: e.id,
          occurredAt: e.occurredAt.toISOString(),
          action: e.action,
          stageNo: e.stageNo,
          stageName: stage?.name ?? null,
          draftNo: e.draftNo,
          fromStatus: e.fromStatus,
          toStatus: e.toStatus,
          outcome: stage ? outcomeLabel(stage.key, e.outcome) : e.outcome,
          reason: e.reason,
          actor: e.actor?.fullName ?? null,
        };
      }),
      actions: canAct
        ? availableActions(state, ctx).map((a) => ({
            type: a.type,
            label: WORKFLOW_ACTION_LABELS[a.type],
            needsReason: actionNeedsReason(a.type),
            outcomes: a.outcomes,
          }))
        : [],
      reviews: nominations.map((n) => ({
        id: n.id,
        draftNo: n.stageTask.draftNo,
        reviewer: { id: n.reviewer.id, fullName: n.reviewer.fullName, team: n.reviewer.team.name },
        nominatedBy: n.nominatedBy.fullName,
        nominatedAt: n.nominatedAt.toISOString(),
        response: n.response,
        responseLabel: n.response ? REVIEW_RESPONSE_LABELS[n.response] : null,
        comment: n.comment,
        respondedAt: n.respondedAt?.toISOString() ?? null,
        recordedBy: n.recordedBy?.fullName ?? null,
      })),
      review: {
        canNominate: canAct && reviewGuard(state, 'NOMINATE', ctx) === null,
        myNominationId:
          canAct && mine && reviewGuard(state, 'RESPOND', ctx) === null ? mine.id : null,
      },
    };
  }
}

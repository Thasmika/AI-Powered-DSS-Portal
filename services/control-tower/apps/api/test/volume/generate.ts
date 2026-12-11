import type { Prisma, PrismaClient } from '@dss/db';
import {
  addSlaDays,
  buildSnapshot,
  type CalendarOptions,
  draftCode,
  type StageKey,
  sopCode,
  sopScopeKey,
  versionCode,
  WORKFLOW_KEYS,
  type WorkflowKey,
  type WorkflowSnapshot,
} from '@dss/shared';

/**
 * Fills a fresh volume database to the BRS design target (section 6): 12 warehouses, 500 clients
 * and about 3000 SOPs with their versions, drafts, workflows, stage tasks and history. Made-up
 * data only. The random numbers come from a fixed seed, so every run makes the same data.
 */

export const VOLUME = { warehouses: 12, clients: 500, linksPerClient: 6 } as const;

const DAY = 86_400_000;
const BATCH = 1000;

/** Mulberry32: small, fast and repeatable. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** "VAAA", "VAAB" and so on: capital letters only, never clashing with the dev clients SCA to SCL. */
function clientCode(index: number): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  return `V${letters[Math.floor(index / 676) % 26]}${letters[Math.floor(index / 26) % 26]}${letters[index % 26]}`;
}

async function insert<T>(rows: T[], write: (batch: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += BATCH) await write(rows.slice(i, i + BATCH));
}

async function nextId(max: Promise<{ _max: { id: number | null } }>): Promise<number> {
  return ((await max)._max.id ?? 0) + 1;
}

export interface VolumeSummary {
  warehouses: number;
  clients: number;
  links: number;
  sops: number;
  versions: number;
  workflows: number;
  running: number;
  stageTasks: number;
  events: number;
  seconds: number;
}

export async function generateVolume(db: PrismaClient, now = new Date()): Promise<VolumeSummary> {
  const started = Date.now();
  const rand = random(20261118);
  const pick = <T>(items: readonly T[]) => items[Math.floor(rand() * items.length)];
  const calendar: CalendarOptions = {
    holidays: new Set((await db.holiday.findMany()).map((h) => h.date.toISOString().slice(0, 10))),
  };

  const user = async (email: string) =>
    (await db.user.findUniqueOrThrow({ where: { email }, select: { id: true } })).id;
  const manager = await user('dss.manager@example.com');
  const owners = [await user('dss.member1@example.com'), await user('dss.member2@example.com')];
  const mbd = await user('mbd.member@example.com');

  // ---------- Warehouses WH07 to WH12 ----------
  for (let n = 7; n <= VOLUME.warehouses; n++) {
    const code = `WH${String(n).padStart(2, '0')}`;
    await db.warehouse.upsert({
      where: { code },
      update: {},
      create: { code, name: `Volume warehouse ${n}` },
    });
  }
  const warehouses = await db.warehouse.findMany({
    select: { id: true, code: true, siteHeadUserId: true },
    orderBy: { code: 'asc' },
  });

  // ---------- 500 clients, each served by 6 warehouses ----------
  const existingClients = await db.client.count();
  const wanted = Math.max(0, VOLUME.clients - existingClients);
  let clientId = await nextId(db.client.aggregate({ _max: { id: true } }));
  const clients = Array.from({ length: wanted }, (_, i) => ({
    id: clientId++,
    code: clientCode(i),
    name: `Volume Client ${clientCode(i)}`,
    mbdOwnerUserId: i % 2 === 0 ? mbd : null,
  }));
  await insert(clients, (data) => db.client.createMany({ data }));
  const links = clients.flatMap((c, i) =>
    Array.from({ length: VOLUME.linksPerClient }, (_, k) => ({
      clientId: c.id,
      warehouseId: warehouses[(i + k * 2) % warehouses.length].id,
    })),
  );
  await insert(links, (data) => db.clientWarehouse.createMany({ data, skipDuplicates: true }));

  // ---------- Definitions as the seed made them ----------
  const definitions = new Map<WorkflowKey, { id: number; snapshot: WorkflowSnapshot }>();
  for (const key of [WORKFLOW_KEYS.SOP_CLIENT, WORKFLOW_KEYS.SOP_GENERAL]) {
    const d = await db.workflowDefinition.findUniqueOrThrow({
      where: { key },
      include: { stages: true },
    });
    definitions.set(key, {
      id: d.id,
      snapshot: buildSnapshot(
        {
          key,
          version: d.version,
          stages: d.stages.map((s) => ({ ...s, key: s.key as StageKey })),
        },
        false,
      ),
    });
  }
  const sopModule = (await db.module.findUniqueOrThrow({ where: { key: 'sop' } })).id;

  // ---------- SOPs: one per client link, plus a General SOP per warehouse ----------
  const codes = new Map(warehouses.map((w) => [w.id, w.code]));
  const clientRows = new Map(clients.map((c) => [c.id, c]));
  const slots = [
    ...links.map((l) => ({ warehouseId: l.warehouseId, client: clientRows.get(l.clientId)! })),
    ...warehouses.map((w) => ({ warehouseId: w.id, client: null })),
  ];

  let sopId = await nextId(db.sop.aggregate({ _max: { id: true } }));
  let versionId = await nextId(db.sopVersion.aggregate({ _max: { id: true } }));
  let draftId = await nextId(db.sopDraft.aggregate({ _max: { id: true } }));
  let workItemId = await nextId(db.workItem.aggregate({ _max: { id: true } }));
  let workflowId = await nextId(db.workflow.aggregate({ _max: { id: true } }));
  let taskId = await nextId(db.stageTask.aggregate({ _max: { id: true } }));

  const sops: Prisma.SopCreateManyInput[] = [];
  const versions: Prisma.SopVersionCreateManyInput[] = [];
  const drafts: Prisma.SopDraftCreateManyInput[] = [];
  const workItems: Prisma.WorkItemCreateManyInput[] = [];
  const workflows: Prisma.WorkflowCreateManyInput[] = [];
  const tasks: Prisma.StageTaskCreateManyInput[] = [];
  const events: Prisma.StageEventCreateManyInput[] = [];
  let running = 0;

  for (const slot of slots) {
    const code = sopCode(codes.get(slot.warehouseId)!, slot.client?.code ?? null);
    const level = slot.client ? 'CLIENT' : 'WAREHOUSE';
    const owner = pick(owners);
    const def = definitions.get(
      slot.client ? WORKFLOW_KEYS.SOP_CLIENT : WORKFLOW_KEYS.SOP_GENERAL,
    )!;
    const siteHead = warehouses.find((w) => w.id === slot.warehouseId)!.siteHeadUserId;
    const assigneeFor = (team: string) =>
      team === 'DSS' ? owner : team === 'MBD' ? (slot.client?.mbdOwnerUserId ?? null) : siteHead;
    const id = sopId++;

    // About 45% Active only, 30% Active with a new version running, 20% first version running,
    // 5% registered with nothing started.
    const roll = rand();
    const kind =
      roll < 0.45 ? 'ACTIVE' : roll < 0.75 ? 'ACTIVE_RUNNING' : roll < 0.95 ? 'RUNNING' : 'NEW';
    const runs: ('DONE' | 'OPEN')[] =
      kind === 'ACTIVE'
        ? ['DONE']
        : kind === 'ACTIVE_RUNNING'
          ? ['DONE', 'OPEN']
          : kind === 'RUNNING'
            ? ['OPEN']
            : [];
    let updatedAt = new Date(now.getTime() - (200 + rand() * 300) * DAY);

    if (kind === 'NEW') {
      const vId = versionId++;
      versions.push({
        id: vId,
        sopId: id,
        versionNo: 1,
        code: versionCode(code, 1),
        reason: 'NEW_SOP',
        openKey: id,
        createdById: manager,
        createdAt: updatedAt,
      });
    }

    let previousVersion: number | null = null;
    runs.forEach((run, index) => {
      const versionNo = index + 1;
      const vId = versionId++;
      const draftNo = rand() < 0.15 ? 2 : 1;
      const stages = def.snapshot.stages;
      const currentIndex = run === 'DONE' ? stages.length : Math.floor(rand() * stages.length);
      // A finished run started 60 to 420 days ago; a running one so its stage started 0 to 25 days ago.
      let clock =
        run === 'DONE'
          ? new Date(now.getTime() - (60 + rand() * 360) * DAY)
          : new Date(now.getTime() - (currentIndex * 4 + rand() * 25) * DAY);
      if (run === 'OPEN' && previousVersion !== null) {
        clock = new Date(Math.max(clock.getTime(), updatedAt.getTime() + DAY));
      }
      const startedAt = clock;
      const wId = workflowId++;
      const wiId = workItemId++;

      for (let d = 1; d <= draftNo; d++) {
        drafts.push({
          id: draftId++,
          versionId: vId,
          draftNo: d,
          code: draftCode(code, versionNo, d),
          createdById: owner,
          createdAt: startedAt,
        });
      }
      events.push({
        workflowId: wId,
        draftNo: 1,
        action: 'STARTED',
        actorUserId: owner,
        occurredAt: startedAt,
      });
      if (draftNo === 2) {
        const tId = taskId++;
        const due = addSlaDays(clock, stages[0].slaDays, calendar);
        const done = new Date(clock.getTime() + (1 + rand() * 3) * DAY);
        tasks.push({
          id: tId,
          workflowId: wId,
          stageNo: stages[1].stageNo,
          draftNo: 1,
          teamKey: stages[1].teamKey,
          assigneeUserId: assigneeFor(stages[1].teamKey),
          status: 'REWORK_REQUIRED',
          startedAt: clock,
          dueAt: due,
          completedAt: done,
          statusChangedAt: done,
        });
        events.push({
          workflowId: wId,
          stageTaskId: tId,
          stageNo: stages[1].stageNo,
          draftNo: 1,
          action: 'RETURN',
          fromStatus: 'IN_PROGRESS',
          toStatus: 'REWORK_REQUIRED',
          reason: 'Volume test: gap found',
          actorUserId: owner,
          occurredAt: done,
        });
        clock = done;
      }

      let currentStageNo: number | null = null;
      let currentTeam: string | null = null;
      let currentDue: Date | null = null;
      for (let s = 0; s < stages.length && s <= currentIndex; s++) {
        const stage = stages[s];
        const tId = taskId++;
        const due = addSlaDays(clock, stage.slaDays, calendar);
        if (s < currentIndex) {
          const done = new Date(clock.getTime() + stage.slaDays * (0.3 + rand() * 1.1) * DAY);
          tasks.push({
            id: tId,
            workflowId: wId,
            stageNo: stage.stageNo,
            draftNo,
            teamKey: stage.teamKey,
            assigneeUserId: assigneeFor(stage.teamKey),
            status: 'COMPLETED',
            startedAt: clock,
            dueAt: due,
            completedAt: done,
            completedById: assigneeFor(stage.teamKey) ?? manager,
            statusChangedAt: done,
          });
          events.push({
            workflowId: wId,
            stageTaskId: tId,
            stageNo: stage.stageNo,
            draftNo,
            action: 'COMPLETE',
            fromStatus: 'IN_PROGRESS',
            toStatus: 'COMPLETED',
            actorUserId: assigneeFor(stage.teamKey) ?? manager,
            occurredAt: done,
          });
          clock = done;
        } else {
          const r = rand();
          const status = r < 0.1 ? 'ON_HOLD' : r < 0.25 ? 'AWAITING_INPUT' : 'IN_PROGRESS';
          tasks.push({
            id: tId,
            workflowId: wId,
            stageNo: stage.stageNo,
            draftNo,
            teamKey: stage.teamKey,
            assigneeUserId: assigneeFor(stage.teamKey),
            status,
            startedAt: clock,
            dueAt: status === 'ON_HOLD' ? null : due,
            pausedRemainingSeconds:
              status === 'ON_HOLD' ? Math.round(stage.slaDays * 43_200) : null,
            statusBeforeHold: status === 'ON_HOLD' ? 'IN_PROGRESS' : null,
            statusChangedAt: clock,
          });
          currentStageNo = stage.stageNo;
          currentTeam = stage.teamKey;
          currentDue = status === 'ON_HOLD' ? null : due;
        }
      }

      const done = run === 'DONE';
      const finishedAt = done ? clock : null;
      updatedAt = clock;
      versions.push({
        id: vId,
        sopId: id,
        versionNo,
        code: versionCode(code, versionNo),
        documentStatus: done ? 'ACTIVE' : 'IN_APPROVAL',
        reason:
          versionNo === 1
            ? 'NEW_SOP'
            : pick(['CLIENT_REQUEST', 'PROCESS_CHANGE', 'PERIODIC_REVIEW'] as const),
        effectiveAt: done ? finishedAt : null,
        activeKey: done ? id : null,
        openKey: done ? null : id,
        createdById: owner,
        createdAt: startedAt,
      });
      previousVersion = vId;

      workItems.push({
        id: wiId,
        moduleId: sopModule,
        itemType: 'SOP_WORKFLOW',
        referenceCode: versionCode(code, versionNo),
        title: `${code}: Volume SOP ${code}`,
        status: done ? 'COMPLETED' : 'IN_PROGRESS',
        currentStage: currentStageNo ? String(currentStageNo) : null,
        dueAt: currentDue,
        warehouseId: slot.warehouseId,
        clientId: slot.client?.id ?? null,
        teamKey: currentTeam,
        assigneeUserId: currentTeam ? assigneeFor(currentTeam) : null,
        createdAt: startedAt,
      });
      workflows.push({
        id: wId,
        sopId: id,
        versionId: vId,
        definitionId: def.id,
        snapshot: def.snapshot as unknown as Prisma.InputJsonValue,
        status: done ? 'COMPLETED' : 'IN_PROGRESS',
        runningKey: done ? null : id,
        currentStageNo,
        draftNo,
        published: done,
        workItemId: wiId,
        startedById: owner,
        startedAt,
        completedAt: finishedAt,
      });
      if (!done) running++;
    });

    sops.push({
      id,
      code,
      scopeKey: sopScopeKey(slot.warehouseId, slot.client?.id ?? null),
      level,
      warehouseId: slot.warehouseId,
      clientId: slot.client?.id ?? null,
      title: `Volume SOP ${code}`,
      ownerUserId: owner,
      createdById: manager,
      createdAt: new Date(now.getTime() - 500 * DAY),
      updatedAt,
    });
  }

  // A SOP with a running V2 keeps V1 Active until V2 publishes (BR-07).
  await insert(sops, (data) => db.sop.createMany({ data }));
  await insert(versions, (data) => db.sopVersion.createMany({ data }));
  await db.$executeRawUnsafe(
    'UPDATE sops s JOIN sop_versions v ON v.activeKey = s.id SET s.currentActiveVersionId = v.id',
  );
  await insert(drafts, (data) => db.sopDraft.createMany({ data }));
  await insert(workItems, (data) => db.workItem.createMany({ data }));
  await insert(workflows, (data) => db.workflow.createMany({ data }));
  await insert(tasks, (data) => db.stageTask.createMany({ data }));
  await insert(events, (data) => db.stageEvent.createMany({ data }));

  return {
    warehouses: warehouses.length,
    clients: await db.client.count(),
    links: await db.clientWarehouse.count(),
    sops: await db.sop.count(),
    versions: versions.length,
    workflows: workflows.length,
    running,
    stageTasks: tasks.length,
    events: events.length,
    seconds: Math.round((Date.now() - started) / 100) / 10,
  };
}

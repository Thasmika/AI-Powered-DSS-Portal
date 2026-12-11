import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@dss/db';
import {
  definitionProblems,
  lockedFlags,
  stageKeyOf,
  type UpdateWorkflowDefinitionRequest,
  WORKFLOW_KEYS,
  type WorkflowDefinitionView,
  type WorkflowKey,
} from '@dss/shared';
import { AuditService } from '../audit/audit.service.js';
import type { Caller } from '../common/caller.js';
import type { ClientInfo } from '../common/client-info.js';
import { PrismaService } from '../database/prisma.service.js';

const include = {
  stages: { orderBy: { stageNo: 'asc' } },
  updatedBy: { select: { fullName: true } },
} satisfies Prisma.WorkflowDefinitionInclude;

type DefinitionRow = Prisma.WorkflowDefinitionGetPayload<{ include: typeof include }>;

const KEYS: readonly string[] = Object.values(WORKFLOW_KEYS);

function toView(row: DefinitionRow): WorkflowDefinitionView {
  const key = row.key as WorkflowKey;
  return {
    key,
    name: row.name,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy?.fullName ?? null,
    stages: row.stages.map((s) => {
      const stageKey = stageKeyOf(s.stageNo);
      return {
        stageNo: s.stageNo,
        key: stageKey,
        name: s.name,
        teamKey: s.teamKey,
        slaDays: s.slaDays,
        evidence: s.evidence,
        applies: s.applies,
        allowReturn: s.allowReturn,
        ...lockedFlags(key, stageKey),
      };
    }),
  };
}

/**
 * The Workflows screen (PLT-03, PLT-13): stage names, owning teams, SLA days, evidence,
 * which stages apply and which may send back. A save raises the version; running
 * workflows keep the snapshot they started with (A-06).
 */
@Injectable()
export class WorkflowDefinitionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<WorkflowDefinitionView[]> {
    const rows = await this.prisma.client.workflowDefinition.findMany({
      include,
      orderBy: { id: 'asc' },
    });
    return rows.map(toView);
  }

  private async find(key: string): Promise<DefinitionRow> {
    const row = KEYS.includes(key)
      ? await this.prisma.client.workflowDefinition.findUnique({ where: { key }, include })
      : null;
    if (!row) throw new NotFoundException('Workflow not found');
    return row;
  }

  async get(key: string): Promise<WorkflowDefinitionView> {
    return toView(await this.find(key));
  }

  async update(
    caller: Caller,
    key: string,
    body: UpdateWorkflowDefinitionRequest,
    info: ClientInfo,
  ): Promise<WorkflowDefinitionView> {
    const row = await this.find(key);
    const problems = definitionProblems(row.key as WorkflowKey, body.stages);
    if (problems.length > 0) {
      throw new BadRequestException({ message: problems[0].message, issues: problems });
    }
    const before = toView(row).stages.map(
      ({ appliesLocked: _applies, returnLocked: _return, ...s }) => s,
    );
    const after = [...body.stages].sort((a, b) => a.stageNo - b.stageNo);
    const changed = after.filter((stage) => {
      const old = before.find((s) => s.stageNo === stage.stageNo)!;
      return (
        old.name !== stage.name ||
        old.teamKey !== stage.teamKey ||
        old.slaDays !== stage.slaDays ||
        old.evidence !== stage.evidence ||
        old.applies !== stage.applies ||
        old.allowReturn !== stage.allowReturn
      );
    });
    if (changed.length === 0) return toView(row);

    await this.prisma.client.$transaction(async (tx) => {
      for (const stage of changed) {
        await tx.stageDefinition.update({
          where: { definitionId_stageNo: { definitionId: row.id, stageNo: stage.stageNo } },
          data: {
            name: stage.name,
            teamKey: stage.teamKey,
            slaDays: stage.slaDays,
            evidence: stage.evidence,
            applies: stage.applies,
            allowReturn: stage.allowReturn,
          },
        });
      }
      await tx.workflowDefinition.update({
        where: { id: row.id },
        data: { version: { increment: 1 }, updatedById: caller.id },
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'WORKFLOW_DEFINITION_CHANGED',
          entityType: 'WorkflowDefinition',
          entityId: row.key,
          before: {
            version: row.version,
            stages: before.filter((s) => changed.some((c) => c.stageNo === s.stageNo)),
          },
          after: { version: row.version + 1, stages: changed },
          ipAddress: info.ipAddress,
        },
        tx,
      );
    });
    return this.get(key);
  }
}

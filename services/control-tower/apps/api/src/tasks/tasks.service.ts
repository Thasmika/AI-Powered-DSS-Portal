import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@dss/db';
import { sopLink } from '@dss/server';
import {
  compareTasks,
  PERMISSIONS,
  ROLE_KEYS,
  SETTING_KEYS,
  slaDaysOverdue,
  slaIndicator,
  type StageStatus,
  type StageTeam,
  type TaskListView,
  type TaskView,
  MODULE_KEYS,
} from '@dss/shared';
import { sopScope } from '../access/access.service.js';
import { CalendarService } from '../calendar/calendar.service.js';
import type { Caller } from '../common/caller.js';
import { PrismaService } from '../database/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { snapshotOf, stageOf } from '../workflows/workflow-state.js';
import { isManager } from '../workflows/workflows.service.js';

const OPEN: StageStatus[] = ['IN_PROGRESS', 'AWAITING_INPUT', 'ON_HOLD'];
const STAGE_TEAMS: StageTeam[] = ['DSS', 'MBD', 'OPS'];

const taskInclude = {
  assignee: { select: { id: true, fullName: true } },
  workflow: {
    select: {
      id: true,
      rowVersion: true,
      currentStageNo: true,
      draftNo: true,
      snapshot: true,
      sop: {
        select: {
          id: true,
          code: true,
          title: true,
          warehouse: { select: { code: true } },
          client: { select: { code: true } },
        },
      },
    },
  },
} satisfies Prisma.StageTaskInclude;

type TaskRow = Prisma.StageTaskGetPayload<{ include: typeof taskInclude }>;

/**
 * My Tasks and the team queue (Step 8). A stage task is listed while it is the current open
 * stage of a running workflow; the SOP scope applies as everywhere else (D5).
 */
@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly calendar: CalendarService,
  ) {}

  /** The stage teams whose unassigned work is also "mine". */
  private myStageTeams(caller: Caller): StageTeam[] {
    const teams: StageTeam[] = [];
    if (
      caller.team.key === 'DSS' &&
      (caller.roles.includes(ROLE_KEYS.DSS_MEMBER) || caller.roles.includes(ROLE_KEYS.DSS_MANAGER))
    ) {
      teams.push('DSS');
    }
    if (caller.roles.includes(ROLE_KEYS.MBD_MEMBER)) teams.push('MBD');
    if (caller.siteHeadOf.length > 0) teams.push('OPS');
    return teams;
  }

  /**
   * Teams this person may open in the team queue: every team for the DSS Manager and the
   * administrator, otherwise their own team. Team managers only read (B-14).
   */
  queueTeams(caller: Caller): StageTeam[] {
    if (isManager(caller)) return STAGE_TEAMS;
    const own = caller.team.key as StageTeam;
    return STAGE_TEAMS.includes(own) ? [own] : [];
  }

  async myTasks(caller: Caller): Promise<TaskListView> {
    const listView = {
      teamKey: null,
      teams: this.queueTeams(caller),
      canReassign: this.canReassign(caller),
    };
    if (!sopModuleOn(caller)) return { tasks: [], ...listView };
    const teams = this.myStageTeams(caller);
    const [stageRows, reviewRows] = await Promise.all([
      this.openTasks(caller, {
        OR: [{ assigneeUserId: caller.id }, { assigneeUserId: null, teamKey: { in: teams } }],
      }),
      this.prisma.client.reviewerNomination.findMany({
        where: {
          reviewerUserId: caller.id,
          removedAt: null,
          response: null,
          stageTask: { status: { in: OPEN }, workflow: { status: 'IN_PROGRESS' } },
        },
        include: { stageTask: { include: taskInclude } },
      }),
    ]);
    const reviews = reviewRows
      .map((r) => r.stageTask)
      .filter((t) => isCurrent(t))
      .map((t) => ({ row: t, kind: 'REVIEW' as const }));
    const tasks = await this.views([
      ...stageRows.map((row) => ({ row, kind: 'STAGE' as const })),
      ...reviews,
    ]);
    return { tasks, ...listView };
  }

  async teamQueue(caller: Caller, requested?: string): Promise<TaskListView> {
    const teams = this.queueTeams(caller);
    if (teams.length === 0) throw new ForbiddenException('You have no team queue');
    const teamKey = (requested ?? teams[0]) as StageTeam;
    if (!teams.includes(teamKey)) throw new ForbiddenException("You cannot see this team's queue");
    const rows = sopModuleOn(caller) ? await this.openTasks(caller, { teamKey }) : [];
    const tasks = await this.views(rows.map((row) => ({ row, kind: 'STAGE' as const })));
    return { tasks, teamKey, teams, canReassign: this.canReassign(caller) };
  }

  private canReassign(caller: Caller): boolean {
    return caller.permissions.includes(PERMISSIONS.TASKS_REASSIGN);
  }

  private async openTasks(caller: Caller, where: Prisma.StageTaskWhereInput): Promise<TaskRow[]> {
    const rows = await this.prisma.client.stageTask.findMany({
      where: {
        AND: [
          where,
          { status: { in: OPEN } },
          { workflow: { status: 'IN_PROGRESS', sop: sopScope(caller) } },
        ],
      },
      include: taskInclude,
      take: 2000,
    });
    return rows.filter(isCurrent);
  }

  private async views(rows: { row: TaskRow; kind: TaskView['kind'] }[]): Promise<TaskView[]> {
    const [dueSoonDays, holidays] = await Promise.all([
      this.settings.getNumber(SETTING_KEYS.SLA_DUE_SOON_DAYS),
      this.calendar.holidaySet(),
    ]);
    const calendar = { holidays };
    const now = new Date();
    return rows
      .map(({ row, kind }): TaskView => {
        const clock = {
          status: row.status,
          dueAt: row.dueAt?.toISOString() ?? null,
          pausedRemainingSeconds: row.pausedRemainingSeconds,
        };
        const stage = stageOf(snapshotOf(row.workflow), row.stageNo);
        const sop = row.workflow.sop;
        return {
          kind,
          stageTaskId: row.id,
          workflowId: row.workflow.id,
          rowVersion: row.workflow.rowVersion,
          sopId: sop.id,
          sopCode: sop.code,
          sopTitle: sop.title,
          warehouseCode: sop.warehouse.code,
          clientCode: sop.client?.code ?? null,
          stageNo: row.stageNo,
          stageName:
            kind === 'REVIEW' ? 'Review the draft' : (stage?.name ?? `Stage ${row.stageNo}`),
          teamKey: row.teamKey,
          status: row.status,
          assignee: row.assignee,
          dueAt: clock.dueAt,
          sla: slaIndicator(clock, now, dueSoonDays, calendar),
          daysOverdue: Math.floor(slaDaysOverdue(clock, now, calendar)),
          link: sopLink(sop.id),
        };
      })
      .sort(compareTasks);
  }
}

function isCurrent(task: TaskRow): boolean {
  return task.workflow.currentStageNo === task.stageNo && task.workflow.draftNo === task.draftNo;
}

/** Every task here is an SOP stage; while that module is switched off there are none to show. */
function sopModuleOn(caller: Caller): boolean {
  return caller.modules.some((m) => m.key === MODULE_KEYS.SOP);
}

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  type AssigneeCandidate,
  PERMISSIONS,
  type ReassignTaskRequest,
  reassignTaskRequestSchema,
  type TaskListView,
  MODULE_KEYS,
} from '@dss/shared';
import type { Request } from 'express';
import { clientInfo } from '../common/client-info.js';
import { type Caller, CurrentCaller, ForModule, RequirePermissions } from '../common/decorators.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { WorkflowsService } from '../workflows/workflows.service.js';
import { TasksService } from './tasks.service.js';

/** My Tasks, the team queue and reassignment (Step 8, B-14). */
@ApiTags('Tasks')
@Controller('tasks')
export class TasksController {
  constructor(
    private readonly tasks: TasksService,
    private readonly workflows: WorkflowsService,
  ) {}

  @Get('my')
  @ApiOperation({
    summary:
      'Stages assigned to me or unassigned in my team, and reviews asked of me; overdue first',
  })
  my(@CurrentCaller() caller: Caller): Promise<TaskListView> {
    return this.tasks.myTasks(caller);
  }

  @Get('team')
  @ApiQuery({ name: 'team', required: false, enum: ['DSS', 'MBD', 'OPS'] })
  @ApiOperation({
    summary: "A team's open stages: any team for the DSS Manager, otherwise one's own team",
  })
  team(@CurrentCaller() caller: Caller, @Query('team') team?: string): Promise<TaskListView> {
    return this.tasks.teamQueue(caller, team);
  }

  @Get(':id/assignee-candidates')
  @ForModule(MODULE_KEYS.SOP)
  @RequirePermissions(PERMISSIONS.TASKS_REASSIGN)
  @ApiOperation({ summary: 'Who a DSS stage can be reassigned to [tasks.reassign]' })
  candidates(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<AssigneeCandidate[]> {
    return this.workflows.assigneeCandidates(caller, id);
  }

  @Post(':id/reassign')
  @ForModule(MODULE_KEYS.SOP)
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.TASKS_REASSIGN)
  @ApiOperation({
    summary:
      'Reassign the current DSS stage within DSS; 409 if the workflow changed [tasks.reassign]',
  })
  @ApiBody({ schema: bodySchema(reassignTaskRequestSchema) })
  async reassign(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(reassignTaskRequestSchema)) body: ReassignTaskRequest,
    @Req() request: Request,
  ): Promise<void> {
    await this.workflows.reassign(caller, id, body, clientInfo(request));
  }
}

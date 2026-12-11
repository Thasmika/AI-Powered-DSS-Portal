import { Body, Controller, Get, Param, Put, Req } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  PERMISSIONS,
  type UpdateWorkflowDefinitionRequest,
  updateWorkflowDefinitionRequestSchema,
  type WorkflowDefinitionView,
} from '@dss/shared';
import type { Request } from 'express';
import { clientInfo } from '../common/client-info.js';
import { type Caller, CurrentCaller, RequirePermissions } from '../common/decorators.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { WorkflowDefinitionsService } from './workflow-definitions.service.js';

/** The Workflows screen of the administrator (PLT-03). */
@ApiTags('Workflows')
@Controller('workflow-definitions')
export class WorkflowDefinitionsController {
  constructor(private readonly definitions: WorkflowDefinitionsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.WORKFLOWS_MANAGE)
  @ApiOperation({ summary: 'The Client and General SOP workflows [workflows.manage]' })
  list(): Promise<WorkflowDefinitionView[]> {
    return this.definitions.list();
  }

  @Get(':key')
  @RequirePermissions(PERMISSIONS.WORKFLOWS_MANAGE)
  @ApiOperation({ summary: 'One workflow with its seven stages [workflows.manage]' })
  get(@Param('key') key: string): Promise<WorkflowDefinitionView> {
    return this.definitions.get(key);
  }

  @Put(':key')
  @RequirePermissions(PERMISSIONS.WORKFLOWS_MANAGE)
  @ApiOperation({
    summary: 'Save the stages; new workflows use them, running ones keep theirs [workflows.manage]',
  })
  @ApiBody({ schema: bodySchema(updateWorkflowDefinitionRequestSchema) })
  update(
    @CurrentCaller() caller: Caller,
    @Param('key') key: string,
    @Body(new ZodValidationPipe(updateWorkflowDefinitionRequestSchema))
    body: UpdateWorkflowDefinitionRequest,
    @Req() request: Request,
  ): Promise<WorkflowDefinitionView> {
    return this.definitions.update(caller, key, body, clientInfo(request));
  }
}

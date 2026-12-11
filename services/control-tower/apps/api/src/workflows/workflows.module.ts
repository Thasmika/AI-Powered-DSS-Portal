import { Module } from '@nestjs/common';
import { WorkflowDefinitionsController } from './workflow-definitions.controller.js';
import { WorkflowDefinitionsService } from './workflow-definitions.service.js';
import { WorkflowsService } from './workflows.service.js';

/** The workflow engine. Its SOP routes live in SopsModule, which also stores stage files. */
@Module({
  controllers: [WorkflowDefinitionsController],
  providers: [WorkflowDefinitionsService, WorkflowsService],
  exports: [WorkflowsService],
})
export class WorkflowsModule {}

import { Module } from '@nestjs/common';
import { WorkflowsModule } from '../workflows/workflows.module.js';
import { SopWorkflowController } from './sop-workflow.controller.js';
import { SopsController } from './sops.controller.js';
import { SopsService } from './sops.service.js';

@Module({
  imports: [WorkflowsModule],
  controllers: [SopsController, SopWorkflowController],
  providers: [SopsService],
  exports: [SopsService],
})
export class SopsModule {}

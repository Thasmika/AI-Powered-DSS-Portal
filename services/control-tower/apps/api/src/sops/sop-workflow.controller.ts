import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  FILE_SIZE_HARD_LIMIT_MB,
  type NominateReviewersRequest,
  nominateReviewersRequestSchema,
  type OutsideReviewRequest,
  outsideReviewRequestSchema,
  PERMISSIONS,
  type RemoveReviewerRequest,
  removeReviewerRequestSchema,
  type ReviewerCandidate,
  type ReviewResponseRequest,
  reviewResponseRequestSchema,
  type StartWorkflowRequest,
  startWorkflowRequestSchema,
  type StoredFileView,
  type WorkflowActionRequest,
  workflowActionRequestSchema,
  type WorkflowView,
  MODULE_KEYS,
} from '@dss/shared';
import type { Request } from 'express';
import { clientInfo } from '../common/client-info.js';
import { type Caller, CurrentCaller, RequirePermissions, ForModule } from '../common/decorators.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { WorkflowsService } from '../workflows/workflows.service.js';
import { SopsService, type UploadedBytes } from './sops.service.js';

/**
 * The SOP workflow (FR-SOP-06 to FR-SOP-15). Who may do what is decided by the workflow
 * engine per stage: the stage team, the SOP owner or the DSS Manager (BR-15).
 */
@ApiTags('SOP workflow')
@ForModule(MODULE_KEYS.SOP)
@Controller()
export class SopWorkflowController {
  constructor(
    private readonly workflows: WorkflowsService,
    private readonly sops: SopsService,
  ) {}

  @Post('sops/:id/workflow')
  @RequirePermissions(PERMISSIONS.SOPS_MANAGE)
  @ApiOperation({
    summary: 'Start the workflow; a new version needs a reason (BR-03) [sops.manage]',
  })
  @ApiBody({ schema: bodySchema(startWorkflowRequestSchema) })
  start(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(startWorkflowRequestSchema)) body: StartWorkflowRequest,
    @Req() request: Request,
  ): Promise<WorkflowView> {
    return this.workflows.start(caller, id, body, clientInfo(request));
  }

  @Post('workflows/:id/actions')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({
    summary: 'Complete, send back, hold, skip or cancel; 409 if the workflow changed [sops.view]',
  })
  @ApiBody({ schema: bodySchema(workflowActionRequestSchema) })
  act(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(workflowActionRequestSchema)) body: WorkflowActionRequest,
    @Req() request: Request,
  ): Promise<WorkflowView> {
    return this.workflows.act(caller, id, body, clientInfo(request));
  }

  @Post('workflows/:id/files')
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: FILE_SIZE_HARD_LIMIT_MB * 1024 * 1024, files: 1 },
    }),
  )
  @ApiOperation({
    summary: 'Evidence for the current stage, by its team; virus checked first [sops.view]',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        purpose: { type: 'string', enum: ['EVIDENCE', 'SIGNATURE'] },
      },
    },
  })
  upload(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: UploadedBytes | undefined,
    @Body('purpose') purpose: string | undefined,
    @Req() request: Request,
  ): Promise<StoredFileView> {
    if (purpose !== undefined && purpose !== 'EVIDENCE' && purpose !== 'SIGNATURE') {
      throw new BadRequestException('purpose must be EVIDENCE or SIGNATURE');
    }
    return this.sops.uploadStageFile(caller, id, file, clientInfo(request), purpose);
  }

  @Get('workflows/:id/reviewer-candidates')
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({ summary: 'Active users who can be nominated as reviewers (B-15) [sops.view]' })
  reviewerCandidates(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ReviewerCandidate[]> {
    return this.workflows.reviewerCandidates(caller, id);
  }

  @Post('workflows/:id/reviewers')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({
    summary: 'Nominate stage 3 reviewers; the SOP owner or DSS Manager only [sops.view]',
  })
  @ApiBody({ schema: bodySchema(nominateReviewersRequestSchema) })
  nominate(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(nominateReviewersRequestSchema)) body: NominateReviewersRequest,
    @Req() request: Request,
  ): Promise<WorkflowView> {
    return this.workflows.nominateReviewers(caller, id, body, clientInfo(request));
  }

  @Post('workflows/:id/reviewers/:nominationId/remove')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({ summary: 'Remove a reviewer who has not responded, with a reason [sops.view]' })
  @ApiBody({ schema: bodySchema(removeReviewerRequestSchema) })
  removeReviewer(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Param('nominationId', ParseIntPipe) nominationId: number,
    @Body(new ZodValidationPipe(removeReviewerRequestSchema)) body: RemoveReviewerRequest,
    @Req() request: Request,
  ): Promise<WorkflowView> {
    return this.workflows.removeReviewer(caller, id, nominationId, body, clientInfo(request));
  }

  @Post('workflows/:id/reviewers/:nominationId/outside-review')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({
    summary:
      'Record an answer the reviewer gave outside the system, with a note; the SOP owner or DSS Manager only [sops.view]',
  })
  @ApiBody({ schema: bodySchema(outsideReviewRequestSchema) })
  recordOutsideReview(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Param('nominationId', ParseIntPipe) nominationId: number,
    @Body(new ZodValidationPipe(outsideReviewRequestSchema)) body: OutsideReviewRequest,
    @Req() request: Request,
  ): Promise<WorkflowView> {
    return this.workflows.recordOutsideReview(caller, id, nominationId, body, clientInfo(request));
  }

  @Post('workflows/:id/review')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({ summary: 'A nominated reviewer responds to the current draft [sops.view]' })
  @ApiBody({ schema: bodySchema(reviewResponseRequestSchema) })
  respond(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(reviewResponseRequestSchema)) body: ReviewResponseRequest,
    @Req() request: Request,
  ): Promise<WorkflowView> {
    return this.workflows.respondToReview(caller, id, body, clientInfo(request));
  }
}

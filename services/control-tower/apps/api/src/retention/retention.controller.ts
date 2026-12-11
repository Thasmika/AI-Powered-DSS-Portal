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
  Res,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { LocalFileStore, writeFileBackup } from '@dss/server';
import {
  type CreateFilePurgeRequest,
  createFilePurgeRequestSchema,
  type DeleteFilePurgeRequest,
  deleteFilePurgeRequestSchema,
  type FilePurgePreview,
  type FilePurgePreviewQuery,
  filePurgePreviewQuerySchema,
  type FilePurgeView,
  PERMISSIONS,
  MODULE_KEYS,
} from '@dss/shared';
import type { Request, Response } from 'express';
import { clientInfo } from '../common/client-info.js';
import { type Caller, CurrentCaller, RequirePermissions, ForModule } from '../common/decorators.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { RetentionService } from './retention.service.js';

/** Backup, then delete, the files of old obsolete versions (B-07). */
@ApiTags('Retention')
@ForModule(MODULE_KEYS.SOP)
@Controller('retention')
@RequirePermissions(PERMISSIONS.FILES_PURGE)
export class RetentionController {
  constructor(
    private readonly retention: RetentionService,
    private readonly store: LocalFileStore,
  ) {}

  @Get('preview')
  @ApiOperation({ summary: 'What a backup for this day would hold [files.purge]' })
  preview(
    @Query(new ZodValidationPipe(filePurgePreviewQuerySchema)) query: FilePurgePreviewQuery,
  ): Promise<FilePurgePreview> {
    return this.retention.preview(query.before);
  }

  @Get('purges')
  @ApiOperation({ summary: 'The latest 50 backups and deletes [files.purge]' })
  list(): Promise<FilePurgeView[]> {
    return this.retention.list();
  }

  @Post('purges')
  @ApiOperation({ summary: 'Fix the files of a backup; nothing is deleted yet [files.purge]' })
  @ApiBody({ schema: bodySchema(createFilePurgeRequestSchema) })
  create(
    @CurrentCaller() caller: Caller,
    @Body(new ZodValidationPipe(createFilePurgeRequestSchema)) body: CreateFilePurgeRequest,
    @Req() request: Request,
  ): Promise<FilePurgeView> {
    return this.retention.create(caller, body, clientInfo(request));
  }

  @Get('purges/:id/backup')
  @ApiOperation({ summary: 'Download the backup zip with its manifest; audited [files.purge]' })
  async backup(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const backup = await this.retention.backup(id);
    response.setHeader('Content-Type', 'application/zip');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(backup.name)}`,
    );
    await writeFileBackup(this.store, backup.entries, response);
    if (response.writableFinished) {
      await this.retention.markDownloaded(caller, id, clientInfo(request));
    }
  }

  @Post('purges/:id/delete')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Delete the files in a downloaded backup; records stay; audited [files.purge]',
  })
  @ApiBody({ schema: bodySchema(deleteFilePurgeRequestSchema) })
  deleteFiles(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(deleteFilePurgeRequestSchema)) body: DeleteFilePurgeRequest,
    @Req() request: Request,
  ): Promise<FilePurgeView> {
    return this.retention.deleteFiles(caller, id, body, clientInfo(request));
  }

  @Post('purges/:id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Close a backup without deleting anything [files.purge]' })
  cancel(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<FilePurgeView> {
    return this.retention.cancel(caller, id, clientInfo(request));
  }
}

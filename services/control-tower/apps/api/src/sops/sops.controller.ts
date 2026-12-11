import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { LocalFileStore } from '@dss/server';
import {
  type CreateSopRequest,
  createSopRequestSchema,
  FILE_SIZE_HARD_LIMIT_MB,
  type ObsoleteListQuery,
  obsoleteListQuerySchema,
  type ObsoleteListResponse,
  PERMISSIONS,
  type SopDetail,
  type SopListQuery,
  sopListQuerySchema,
  type SopListResponse,
  type StoredFileView,
  UPLOAD_KINDS,
  type UpdateSopRequest,
  updateSopRequestSchema,
  type UploadFileRequest,
  uploadFileRequestSchema,
  MODULE_KEYS,
} from '@dss/shared';
import type { Request } from 'express';
import { clientInfo } from '../common/client-info.js';
import { type Caller, CurrentCaller, RequirePermissions, ForModule } from '../common/decorators.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { SopsService, type UploadedBytes } from './sops.service.js';

/** The SOP library in the caller's scope (FR-SOP-01, FR-SOP-05). Out-of-scope SOPs answer 404. */
@ApiTags('SOPs')
@ForModule(MODULE_KEYS.SOP)
@Controller('sops')
export class SopsController {
  constructor(
    private readonly sops: SopsService,
    private readonly store: LocalFileStore,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({ summary: 'The SOP register: search, filters and paging [sops.view]' })
  list(
    @CurrentCaller() caller: Caller,
    @Query(new ZodValidationPipe(sopListQuerySchema)) query: SopListQuery,
  ): Promise<SopListResponse> {
    return this.sops.list(caller, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.SOPS_MANAGE)
  @ApiOperation({ summary: 'Register an SOP with version 1, draft 1 [sops.manage]' })
  @ApiBody({ schema: bodySchema(createSopRequestSchema) })
  create(
    @CurrentCaller() caller: Caller,
    @Body(new ZodValidationPipe(createSopRequestSchema)) body: CreateSopRequest,
    @Req() request: Request,
  ): Promise<SopDetail> {
    return this.sops.create(caller, body, clientInfo(request));
  }

  @Get('obsolete')
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({
    summary: 'The Obsolete SOPs library: obsolete versions with their documents [sops.view]',
  })
  listObsolete(
    @CurrentCaller() caller: Caller,
    @Query(new ZodValidationPipe(obsoleteListQuerySchema)) query: ObsoleteListQuery,
  ): Promise<ObsoleteListResponse> {
    return this.sops.listObsolete(caller, query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({ summary: 'One SOP with versions, files and history [sops.view]' })
  get(@CurrentCaller() caller: Caller, @Param('id', ParseIntPipe) id: number): Promise<SopDetail> {
    return this.sops.get(caller, id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.SOPS_MANAGE)
  @ApiOperation({ summary: 'Change title, owner or agreement clause [sops.manage]' })
  @ApiBody({ schema: bodySchema(updateSopRequestSchema) })
  update(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateSopRequestSchema)) body: UpdateSopRequest,
    @Req() request: Request,
  ): Promise<SopDetail> {
    return this.sops.update(caller, id, body, clientInfo(request));
  }

  @Post(':id/files')
  @RequirePermissions(PERMISSIONS.SOPS_MANAGE)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: FILE_SIZE_HARD_LIMIT_MB * 1024 * 1024, files: 1 },
    }),
  )
  @ApiOperation({
    summary: 'Upload an SOP document or reference file; it is virus checked first [sops.manage]',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['kind', 'file'],
      properties: {
        kind: { type: 'string', enum: [...UPLOAD_KINDS] },
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  upload(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(uploadFileRequestSchema)) body: UploadFileRequest,
    @UploadedFile() file: UploadedBytes | undefined,
    @Req() request: Request,
  ): Promise<StoredFileView> {
    return this.sops.upload(caller, id, body, file, clientInfo(request));
  }

  @Get(':id/files/:fileId/download')
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({ summary: 'Download a file that passed the virus check; audited [sops.view]' })
  async download(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Param('fileId', ParseIntPipe) fileId: number,
    @Req() request: Request,
  ): Promise<StreamableFile> {
    const file = await this.sops.prepareDownload(caller, id, fileId, clientInfo(request));
    return new StreamableFile(this.store.read(file.key), {
      type: file.mimeType,
      length: file.size,
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    });
  }

  @Get(':id/files/:fileId/view')
  @RequirePermissions(PERMISSIONS.SOPS_VIEW)
  @ApiOperation({
    summary: 'Open a PDF or picture in the browser; same checks as download; audited [sops.view]',
  })
  async view(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Param('fileId', ParseIntPipe) fileId: number,
    @Req() request: Request,
  ): Promise<StreamableFile> {
    const file = await this.sops.prepareDownload(caller, id, fileId, clientInfo(request), 'view');
    return new StreamableFile(this.store.read(file.key), {
      type: file.mimeType,
      length: file.size,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    });
  }
}

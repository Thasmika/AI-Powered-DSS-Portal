import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Req,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { LocalFileStore } from '@dss/server';
import {
  FILE_SIZE_HARD_LIMIT_MB,
  IMPORT_WORKBOOK_MAX_MB,
  type ImportBatchDetail,
  type ImportBatchSummary,
  type ImportFileView,
  PERMISSIONS,
  type SignOffRequest,
  signOffRequestSchema,
  MODULE_KEYS,
} from '@dss/shared';
import type { Request } from 'express';
import { clientInfo } from '../common/client-info.js';
import { type Caller, CurrentCaller, RequirePermissions, ForModule } from '../common/decorators.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import type { UploadedBytes } from '../sops/sops.service.js';
import { ImportsService } from './imports.service.js';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function attachment(name: string): string {
  return `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function singleFileBody(field: string) {
  return {
    schema: {
      type: 'object',
      required: [field],
      properties: { [field]: { type: 'string', format: 'binary' } },
    },
  };
}

/** The one-time SOP register import with dry run, reconciliation and sign-off (C-11). */
@ApiTags('Imports')
@ForModule(MODULE_KEYS.SOP)
@Controller('imports')
export class ImportsController {
  constructor(
    private readonly imports: ImportsService,
    private readonly store: LocalFileStore,
  ) {}

  @Get('template')
  @RequirePermissions(PERMISSIONS.IMPORTS_MANAGE)
  @ApiOperation({ summary: 'The blank import workbook with instructions [imports.manage]' })
  async template(): Promise<StreamableFile> {
    return new StreamableFile(await this.imports.template(), {
      type: XLSX_TYPE,
      disposition: attachment('SOP import template.xlsx'),
    });
  }

  @Get()
  @RequirePermissions(PERMISSIONS.IMPORTS_MANAGE)
  @ApiOperation({ summary: 'The latest 100 imports [imports.manage]' })
  list(): Promise<ImportBatchSummary[]> {
    return this.imports.list();
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.IMPORTS_MANAGE)
  @ApiOperation({ summary: 'One import with its issues, files and totals [imports.manage]' })
  get(@Param('id', ParseIntPipe) id: number): Promise<ImportBatchDetail> {
    return this.imports.get(id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.IMPORTS_MANAGE)
  @UseInterceptors(
    FileInterceptor('workbook', {
      limits: { fileSize: IMPORT_WORKBOOK_MAX_MB * 1024 * 1024, files: 1 },
    }),
  )
  @ApiOperation({
    summary: 'Upload a filled-in workbook; the check runs in the worker [imports.manage]',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody(singleFileBody('workbook'))
  create(
    @CurrentCaller() caller: Caller,
    @UploadedFile() file: UploadedBytes | undefined,
    @Req() request: Request,
  ): Promise<ImportBatchDetail> {
    return this.imports.create(caller, file, clientInfo(request));
  }

  @Post(':id/files')
  @RequirePermissions(PERMISSIONS.IMPORTS_MANAGE)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: FILE_SIZE_HARD_LIMIT_MB * 1024 * 1024, files: 1 },
    }),
  )
  @ApiOperation({
    summary: 'Upload one SOP document named in the File name column [imports.manage]',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody(singleFileBody('file'))
  addFile(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() file: UploadedBytes | undefined,
    @Req() request: Request,
  ): Promise<ImportFileView> {
    return this.imports.addFile(caller, id, file, clientInfo(request));
  }

  @Post(':id/dry-run')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.IMPORTS_MANAGE)
  @ApiOperation({ summary: 'Run the check again, for example after adding files [imports.manage]' })
  recheck(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<ImportBatchDetail> {
    return this.imports.recheck(caller, id, clientInfo(request));
  }

  @Get(':id/error-report')
  @RequirePermissions(PERMISSIONS.IMPORTS_MANAGE)
  @ApiOperation({ summary: 'The workbook listing every problem and the totals [imports.manage]' })
  async errorReport(@Param('id', ParseIntPipe) id: number): Promise<StreamableFile> {
    const report = await this.imports.errorReport(id);
    return new StreamableFile(this.store.read(report.key), {
      type: XLSX_TYPE,
      disposition: attachment(report.name),
    });
  }

  @Post(':id/commit')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.IMPORTS_MANAGE)
  @ApiOperation({
    summary: 'Write the accepted rows; SOP IDs that exist are left alone [imports.manage]',
  })
  commit(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<ImportBatchDetail> {
    return this.imports.commit(caller, id, clientInfo(request));
  }

  @Post(':id/sign-off')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.IMPORTS_SIGN_OFF)
  @ApiOperation({ summary: 'Confirm the totals match the source register [imports.signOff]' })
  @ApiBody({ schema: bodySchema(signOffRequestSchema) })
  signOff(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(signOffRequestSchema)) body: SignOffRequest,
    @Req() request: Request,
  ): Promise<ImportBatchDetail> {
    return this.imports.signOff(caller, id, body, clientInfo(request));
  }
}

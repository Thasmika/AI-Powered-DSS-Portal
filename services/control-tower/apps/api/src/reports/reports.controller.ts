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
  StreamableFile,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { LocalFileStore } from '@dss/server';
import {
  type ReportExportQuery,
  reportExportQuerySchema,
  type ReportListItem,
  type ReportQuery,
  reportQuerySchema,
  type ReportView,
  type WeeklyArchiveItem,
  type WeeklyRecipientRequest,
  weeklyRecipientRequestSchema,
  type WeeklyRecipientsView,
} from '@dss/shared';
import type { Request } from 'express';
import { clientInfo } from '../common/client-info.js';
import { type Caller, CurrentCaller } from '../common/decorators.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ReportsService } from './reports.service.js';

function attachment(name: string): string {
  return `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function inline(name: string): string {
  return `inline; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * The 17 reports (Decision Log 3.2). Viewing is open within scope (the administration
 * reports need the right); exports need the person's effective export right (403 otherwise).
 */
@ApiTags('Reports')
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly store: LocalFileStore,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Every report, with whether the caller may view and export it' })
  list(@CurrentCaller() caller: Caller): ReportListItem[] {
    return this.reports.list(caller);
  }

  @Get('weekly/archive')
  @ApiOperation({
    summary: 'Department-wide weekly PDFs made by the worker [weekly right, all scope]',
  })
  weeklyArchive(@CurrentCaller() caller: Caller): Promise<WeeklyArchiveItem[]> {
    return this.reports.weeklyArchive(caller);
  }

  @Get('weekly/archive/:id')
  @ApiOperation({ summary: 'Download one kept weekly PDF; audited [weekly right, all scope]' })
  async weeklyArchiveFile(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<StreamableFile> {
    const file = await this.reports.weeklyArchiveFile(caller, id, clientInfo(request));
    return new StreamableFile(this.store.read(file.key), {
      type: 'application/pdf',
      length: file.size,
      disposition: attachment(file.name),
    });
  }

  @Get('weekly/archive/:id/view')
  @ApiOperation({
    summary: 'Open one kept weekly PDF in the browser; audited [weekly right, all scope]',
  })
  async weeklyArchiveView(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<StreamableFile> {
    const file = await this.reports.weeklyArchiveFile(caller, id, clientInfo(request), 'view');
    return new StreamableFile(this.store.read(file.key), {
      type: 'application/pdf',
      length: file.size,
      disposition: inline(file.name),
    });
  }

  @Get('weekly/recipients')
  @ApiOperation({
    summary: 'Who receives the weekly PDF, and who can be added [reportGrants.manage]',
  })
  weeklyRecipients(@CurrentCaller() caller: Caller): Promise<WeeklyRecipientsView> {
    return this.reports.weeklyRecipients(caller);
  }

  @Post('weekly/recipients')
  @HttpCode(200)
  @ApiOperation({ summary: 'Add a person to the weekly PDF list; audited [reportGrants.manage]' })
  @ApiBody({ schema: bodySchema(weeklyRecipientRequestSchema) })
  addWeeklyRecipient(
    @CurrentCaller() caller: Caller,
    @Body(new ZodValidationPipe(weeklyRecipientRequestSchema)) body: WeeklyRecipientRequest,
    @Req() request: Request,
  ): Promise<WeeklyRecipientsView> {
    return this.reports.addWeeklyRecipient(caller, body.userId, clientInfo(request));
  }

  @Post('weekly/recipients/:userId/remove')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Take a person off the weekly PDF list; audited [reportGrants.manage]',
  })
  removeWeeklyRecipient(
    @CurrentCaller() caller: Caller,
    @Param('userId', ParseIntPipe) userId: number,
    @Req() request: Request,
  ): Promise<WeeklyRecipientsView> {
    return this.reports.removeWeeklyRecipient(caller, userId, clientInfo(request));
  }

  @Get(':key')
  @ApiOperation({ summary: 'One report on screen, within the caller scope' })
  view(
    @CurrentCaller() caller: Caller,
    @Param('key') key: string,
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQuery,
  ): Promise<ReportView> {
    return this.reports.view(caller, key, query);
  }

  @Get(':key/export')
  @ApiOperation({
    summary: 'Download a report as xlsx or csv (weekly also pdf); in-scope rows only; audited',
  })
  async export(
    @CurrentCaller() caller: Caller,
    @Param('key') key: string,
    @Query(new ZodValidationPipe(reportExportQuerySchema)) query: ReportExportQuery,
    @Req() request: Request,
  ): Promise<StreamableFile> {
    const { format, ...filters } = query;
    const file = await this.reports.export(caller, key, filters, format, clientInfo(request));
    return new StreamableFile(file.data, {
      type: file.type,
      length: file.data.length,
      disposition: attachment(file.name),
    });
  }
}

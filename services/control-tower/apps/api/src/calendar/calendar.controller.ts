import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateHolidayRequest,
  createHolidayRequestSchema,
  type DueDateQuery,
  dueDateQuerySchema,
  type DueDateResponse,
  holidayListQuerySchema,
  type HolidayView,
  PERMISSIONS,
} from '@dss/shared';
import type { Request } from 'express';
import { clientInfo } from '../common/client-info.js';
import { type Caller, CurrentCaller, RequirePermissions } from '../common/decorators.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { CalendarService } from './calendar.service.js';

/** The holiday calendar and the SLA due-date calculator (C-20). Any signed-in person may read them. */
@ApiTags('Calendar')
@Controller()
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  @Get('holidays')
  @ApiOperation({ summary: 'Holidays, optionally for one year' })
  list(
    @Query(new ZodValidationPipe(holidayListQuerySchema)) query: { year?: number },
  ): Promise<HolidayView[]> {
    return this.calendar.list(query.year);
  }

  @Post('holidays')
  @RequirePermissions(PERMISSIONS.REFERENCE_MANAGE)
  @ApiOperation({ summary: 'Add a holiday [reference.manage]' })
  @ApiBody({ schema: bodySchema(createHolidayRequestSchema) })
  add(
    @CurrentCaller() caller: Caller,
    @Body(new ZodValidationPipe(createHolidayRequestSchema)) body: CreateHolidayRequest,
    @Req() request: Request,
  ): Promise<HolidayView> {
    return this.calendar.add(caller, body, clientInfo(request));
  }

  @Delete('holidays/:id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.REFERENCE_MANAGE)
  @ApiOperation({ summary: 'Remove a future holiday [reference.manage]' })
  async remove(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<void> {
    await this.calendar.remove(caller, id, clientInfo(request));
  }

  @Get('calendar/due')
  @ApiOperation({ summary: 'When a stage of this many SLA days, started at "from", is due' })
  async due(
    @Query(new ZodValidationPipe(dueDateQuerySchema)) query: DueDateQuery,
  ): Promise<DueDateResponse> {
    const from = new Date(query.from);
    const dueAt = await this.calendar.dueDate(from, query.days);
    return { from: from.toISOString(), days: query.days, dueAt: dueAt.toISOString() };
  }
}

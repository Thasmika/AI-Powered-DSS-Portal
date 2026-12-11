import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateUserRequest,
  createUserRequestSchema,
  PERMISSIONS,
  type ReportGrantRequest,
  reportGrantRequestSchema,
  type ReportGrantRow,
  type UpdateUserRequest,
  updateUserRequestSchema,
  type UserDetail,
  type UserListQuery,
  userListQuerySchema,
  type UserListResponse,
} from '@dss/shared';
import type { Request } from 'express';
import { type Caller, CurrentCaller, RequirePermissions } from '../common/decorators.js';
import { clientInfo } from '../common/client-info.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ReportGrantsService } from './report-grants.service.js';
import { UsersService } from './users.service.js';

@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly reportGrants: ReportGrantsService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.USERS_VIEW)
  @ApiOperation({ summary: 'List users with search, filters, paging and sorting [users.view]' })
  list(
    @Query(new ZodValidationPipe(userListQuerySchema)) query: UserListQuery,
  ): Promise<UserListResponse> {
    return this.users.list(query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiOperation({ summary: 'Create a user and e-mail the invite [users.manage]' })
  @ApiBody({ schema: bodySchema(createUserRequestSchema) })
  create(
    @CurrentCaller() caller: Caller,
    @Body(new ZodValidationPipe(createUserRequestSchema)) body: CreateUserRequest,
    @Req() request: Request,
  ): Promise<UserDetail> {
    return this.users.create(caller, body, clientInfo(request));
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.USERS_VIEW)
  @ApiOperation({ summary: 'User details, status and open sessions [users.view]' })
  get(@Param('id', ParseIntPipe) id: number): Promise<UserDetail> {
    return this.users.get(id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiOperation({
    summary: 'Change name, e-mail, team, roles, warehouses or active [users.manage]',
  })
  @ApiBody({ schema: bodySchema(updateUserRequestSchema) })
  update(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateUserRequestSchema)) body: UpdateUserRequest,
    @Req() request: Request,
  ): Promise<UserDetail> {
    return this.users.update(caller, id, body, clientInfo(request));
  }

  @Post(':id/resend-invite')
  @HttpCode(202)
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiOperation({
    summary: 'Send a new invite link (only before a password is set) [users.manage]',
  })
  async resendInvite(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ message: string }> {
    await this.users.resendInvite(caller, id);
    return { message: 'A new invite link will be e-mailed shortly' };
  }

  @Post(':id/send-reset')
  @HttpCode(202)
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiOperation({ summary: 'E-mail a password reset link [users.manage]' })
  async sendReset(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ message: string }> {
    await this.users.sendReset(caller, id);
    return { message: 'A reset link will be e-mailed shortly' };
  }

  @Post(':id/end-sessions')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.USERS_MANAGE)
  @ApiOperation({ summary: 'Sign the user out everywhere [users.manage]' })
  endSessions(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<{ ended: number }> {
    return this.users.endSessions(caller, id, clientInfo(request));
  }

  @Get(':id/report-grants')
  @RequirePermissions(PERMISSIONS.REPORT_GRANTS_MANAGE)
  @ApiOperation({
    summary: 'Each report with default, override and effective value [reportGrants.manage]',
  })
  listReportGrants(@Param('id', ParseIntPipe) id: number): Promise<ReportGrantRow[]> {
    return this.reportGrants.list(id);
  }

  @Put(':id/report-grants/:reportKey')
  @RequirePermissions(PERMISSIONS.REPORT_GRANTS_MANAGE)
  @ApiOperation({ summary: 'Give, remove or return a report to default [reportGrants.manage]' })
  @ApiBody({ schema: bodySchema(reportGrantRequestSchema) })
  setReportGrant(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Param('reportKey') reportKey: string,
    @Body(new ZodValidationPipe(reportGrantRequestSchema)) body: ReportGrantRequest,
    @Req() request: Request,
  ): Promise<ReportGrantRow[]> {
    return this.reportGrants.set(caller, id, reportKey, body, clientInfo(request));
  }
}

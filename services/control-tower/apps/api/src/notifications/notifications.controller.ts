import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  type NotificationListView,
  type NotificationTemplateView,
  PERMISSIONS,
  type UpdateNotificationTemplateRequest,
  updateNotificationTemplateRequestSchema,
} from '@dss/shared';
import type { Request } from 'express';
import { clientInfo } from '../common/client-info.js';
import { type Caller, CurrentCaller, Passive, RequirePermissions } from '../common/decorators.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { NotificationsService } from './notifications.service.js';

@ApiTags('Notifications')
@Controller()
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('notifications')
  @ApiQuery({ name: 'unread', required: false, description: '1 = unread only' })
  @ApiOperation({ summary: 'My latest notices and the unread count' })
  list(
    @CurrentCaller() caller: Caller,
    @Query('unread') unread?: string,
  ): Promise<NotificationListView> {
    return this.notifications.list(caller, unread === '1');
  }

  @Get('notifications/unread-count')
  @Passive()
  @ApiOperation({
    summary: 'The number on the bell; asked every 60 seconds and not counted as activity',
  })
  unreadCount(@CurrentCaller() caller: Caller): Promise<{ unread: number }> {
    return this.notifications.unreadCount(caller);
  }

  @Post('notifications/:id/read')
  @HttpCode(204)
  @ApiOperation({ summary: 'Mark one of my notices as read' })
  async markRead(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    await this.notifications.markRead(caller, id);
  }

  @Post('notifications/read-all')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark all my notices as read' })
  markAllRead(@CurrentCaller() caller: Caller): Promise<{ marked: number }> {
    return this.notifications.markAllRead(caller);
  }

  @Get('notification-templates')
  @RequirePermissions(PERMISSIONS.NOTIFICATIONS_MANAGE)
  @ApiOperation({ summary: 'Every notice template with its rule [notifications.manage]' })
  templates(): Promise<NotificationTemplateView[]> {
    return this.notifications.templates();
  }

  @Put('notification-templates/:key')
  @RequirePermissions(PERMISSIONS.NOTIFICATIONS_MANAGE)
  @ApiOperation({
    summary: 'Change the wording and channels of one notice [notifications.manage]',
  })
  @ApiBody({ schema: bodySchema(updateNotificationTemplateRequestSchema) })
  updateTemplate(
    @CurrentCaller() caller: Caller,
    @Param('key') key: string,
    @Body(new ZodValidationPipe(updateNotificationTemplateRequestSchema))
    body: UpdateNotificationTemplateRequest,
    @Req() request: Request,
  ): Promise<NotificationTemplateView> {
    return this.notifications.updateTemplate(caller, key, body, clientInfo(request));
  }
}

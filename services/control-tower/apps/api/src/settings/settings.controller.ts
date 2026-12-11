import { Body, Controller, ForbiddenException, Get, Param, Patch, Req } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  canChangeSettingGroup,
  SETTING_KEYS,
  settingDefinition,
  type SettingView,
  type UpdateSettingRequest,
  updateSettingRequestSchema,
} from '@dss/shared';
import type { Request } from 'express';
import { clientInfo } from '../common/client-info.js';
import { type Caller, CurrentCaller } from '../common/decorators.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { SettingsService } from './settings.service.js';

/** The settings screen (N-01). A change takes effect within a minute. */
@ApiTags('Settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @ApiOperation({
    summary:
      'The settings the caller may change, with limits and current values [settings.manage, or settings.sla.manage for the SLA group]',
  })
  async list(@CurrentCaller() caller: Caller): Promise<SettingView[]> {
    const mine = (await this.settings.list()).filter((s) =>
      canChangeSettingGroup(caller.permissions, s.group),
    );
    if (mine.length === 0) throw new ForbiddenException('You do not have permission to do this');
    return mine;
  }

  @Get('password-rule')
  @ApiOperation({ summary: 'The password minimum length, for the account page' })
  async passwordRule(): Promise<{ minLength: number }> {
    return { minLength: await this.settings.getNumber(SETTING_KEYS.AUTH_PASSWORD_MIN_LENGTH) };
  }

  @Patch(':key')
  @ApiOperation({
    summary:
      'Change one setting within its limits [settings.manage, or settings.sla.manage for the SLA group]',
  })
  @ApiBody({ schema: bodySchema(updateSettingRequestSchema) })
  update(
    @CurrentCaller() caller: Caller,
    @Param('key') key: string,
    @Body(new ZodValidationPipe(updateSettingRequestSchema)) body: UpdateSettingRequest,
    @Req() request: Request,
  ): Promise<SettingView> {
    const definition = settingDefinition(key);
    if (definition && !canChangeSettingGroup(caller.permissions, definition.group)) {
      throw new ForbiddenException('You do not have permission to do this');
    }
    return this.settings.update(caller, key, body.value, clientInfo(request));
  }
}

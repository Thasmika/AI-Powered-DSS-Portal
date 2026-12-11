import { Body, Controller, Get, Header, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ChangePasswordRequest,
  changePasswordRequestSchema,
  type CheckLinkRequest,
  checkLinkRequestSchema,
  type CheckLinkResponse,
  type CurrentUser,
  FORGOT_PASSWORD_MESSAGE,
  type ForgotPasswordRequest,
  forgotPasswordRequestSchema,
  type LoginRequest,
  loginRequestSchema,
  type SessionTiming,
  type SetPasswordRequest,
  setPasswordRequestSchema,
} from '@dss/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { type Caller, CurrentCaller, Passive, Public } from '../common/decorators.js';
import { clientInfo } from '../common/client-info.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AuthService } from './auth.service.js';
import { PasswordService } from './password.service.js';
import { SESSION_COOKIE, sessionCookieOptions } from './session-cookie.js';
import { SessionService } from './session.service.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Sign in with e-mail and password; sets the session cookie' })
  @ApiBody({ schema: z.toJSONSchema(loginRequestSchema, { io: 'input' }) as object })
  async login(
    @Body(new ZodValidationPipe(loginRequestSchema)) body: LoginRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CurrentUser> {
    const { token, user } = await this.auth.login(body, clientInfo(request));
    response.cookie(SESSION_COOKIE, token, this.cookieOptions());
    return user;
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Sign out; ends this session' })
  async logout(
    @CurrentCaller() caller: Caller,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(caller, clientInfo(request));
    response.clearCookie(SESSION_COOKIE, this.cookieOptions());
  }

  @Public()
  @Post('check-link')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Is an invite or reset link still valid? Shows the masked e-mail' })
  @ApiBody({ schema: z.toJSONSchema(checkLinkRequestSchema, { io: 'input' }) as object })
  checkLink(
    @Body(new ZodValidationPipe(checkLinkRequestSchema)) body: CheckLinkRequest,
    @Req() request: Request,
  ): Promise<CheckLinkResponse> {
    return this.passwords.checkLink(body.token, clientInfo(request));
  }

  @Public()
  @Post('set-password')
  @HttpCode(204)
  @ApiOperation({ summary: 'Choose a password from an invite or reset link' })
  @ApiBody({ schema: z.toJSONSchema(setPasswordRequestSchema, { io: 'input' }) as object })
  async setPassword(
    @Body(new ZodValidationPipe(setPasswordRequestSchema)) body: SetPasswordRequest,
    @Req() request: Request,
  ): Promise<void> {
    await this.passwords.setPassword(body, clientInfo(request));
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(202)
  @ApiOperation({ summary: 'Ask for a reset link; same answer whether or not the account exists' })
  @ApiBody({ schema: z.toJSONSchema(forgotPasswordRequestSchema, { io: 'input' }) as object })
  async forgotPassword(
    @Body(new ZodValidationPipe(forgotPasswordRequestSchema)) body: ForgotPasswordRequest,
    @Req() request: Request,
  ): Promise<{ message: string }> {
    await this.passwords.forgotPassword(body.email, clientInfo(request));
    return { message: FORGOT_PASSWORD_MESSAGE };
  }

  @Post('change-password')
  @HttpCode(204)
  @ApiOperation({ summary: 'Change your own password; signs out your other sessions' })
  @ApiBody({ schema: z.toJSONSchema(changePasswordRequestSchema, { io: 'input' }) as object })
  async changePassword(
    @CurrentCaller() caller: Caller,
    @Body(new ZodValidationPipe(changePasswordRequestSchema)) body: ChangePasswordRequest,
    @Req() request: Request,
  ): Promise<void> {
    await this.passwords.changePassword(caller, body, clientInfo(request));
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'The signed-in person, their roles, warehouses and export rights' })
  me(@CurrentCaller() caller: Caller): CurrentUser {
    const { sessionId: _sessionId, ...user } = caller;
    return user;
  }

  @Get('session')
  @Passive()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'When this session ends; checking it does not count as activity' })
  session(@CurrentCaller() caller: Caller): Promise<SessionTiming> {
    return this.sessions.timing(caller.sessionId);
  }

  private cookieOptions() {
    return sessionCookieOptions(this.config.get('COOKIE_SECURE') === 'true');
  }
}

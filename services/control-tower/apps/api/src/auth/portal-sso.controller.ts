import { Body, Controller, Header, HttpCode, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { Public } from '../common/decorators.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PortalSsoService } from './portal-sso.service.js';

/** Header the DSS Portal server sends with PORTAL_SSO_SECRET. */
export const PORTAL_SECRET_HEADER = 'x-dss-portal-secret';

const portalUserSchema = z.object({
  username: z.string().trim().min(1).max(200),
  fullName: z.string().max(200).default(''),
  role: z.enum(['admin', 'manager']),
  /** The person's browser, as the portal saw it (for the session and audit rows). */
  ipAddress: z.string().max(45).nullable().default(null),
  userAgent: z.string().max(255).nullable().default(null),
});

/**
 * Server-to-server only: the DSS Portal blocks this address for browsers and
 * calls it itself with the shared secret. Answers the session token, which the
 * portal sets as the dss_session cookie.
 */
@ApiExcludeController()
@Controller('auth/portal-sso')
export class PortalSsoController {
  constructor(private readonly sso: PortalSsoService) {}

  @Public()
  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async signIn(
    @Req() request: Request,
    @Body(new ZodValidationPipe(portalUserSchema)) body: z.infer<typeof portalUserSchema>,
  ): Promise<{ token: string }> {
    this.sso.checkSecret(request.get(PORTAL_SECRET_HEADER));
    const { ipAddress, userAgent, ...user } = body;
    return this.sso.signIn(user, { ipAddress, userAgent });
  }
}

import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { CSRF_HEADER, type Permission } from '@dss/shared';
import type { Request, Response } from 'express';
import { AccessService } from '../access/access.service.js';
import {
  IS_PASSIVE_KEY,
  IS_PUBLIC_KEY,
  MODULE_KEY,
  PERMISSIONS_KEY,
} from '../common/decorators.js';
import { SESSION_COOKIE, sessionCookieOptions } from './session-cookie.js';
import { SessionService } from './session.service.js';

/**
 * Guard 1 of 4: default deny (N-05). Every route needs a valid session unless it is marked @Public().
 * A new route is therefore protected even if its author forgets to add anything.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly access: AccessService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (isPublic(this.reflector, context)) return true;

    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const token: unknown = request.cookies?.[SESSION_COOKIE];

    if (typeof token === 'string') {
      const passive =
        this.reflector.getAllAndOverride<boolean | undefined>(IS_PASSIVE_KEY, [
          context.getHandler(),
          context.getClass(),
        ]) === true;
      const session = await this.sessions.validate(token, { touch: !passive });
      const user = session ? await this.access.loadCurrentUser(session.userId) : null;
      if (session && user) {
        request.caller = { ...user, sessionId: session.sessionId };
        return true;
      }
      http
        .getResponse<Response>()
        .clearCookie(
          SESSION_COOKIE,
          sessionCookieOptions(this.config.get('COOKIE_SECURE') === 'true'),
        );
    }
    throw new UnauthorizedException('Your session has ended. Please sign in again.');
  }
}

const CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Guard 2 of 4: cross-site request check (D8). Every change request must carry
 * X-DSS-Request: 1. A form on another website cannot add this header, so it
 * cannot make a signed-in browser change anything here.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (!CHANGING_METHODS.has(request.method)) return true;
    if (request.get(CSRF_HEADER) === '1') return true;
    throw new ForbiddenException(`Missing ${CSRF_HEADER} header`);
  }
}

/** Guard 4 of 4: checks @RequirePermissions(...) against the caller's roles. */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Permission[] | undefined>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required?.length) return true;

    const caller = context.switchToHttp().getRequest<Request>().caller;
    if (caller && required.every((p) => caller.permissions.includes(p))) return true;
    throw new ForbiddenException('You do not have permission to do this');
  }
}

/** Guard 3 of 4: a route of a module that is switched off answers 404 (@ForModule). */
@Injectable()
export class ModuleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const key = this.reflector.getAllAndOverride<string | undefined>(MODULE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!key) return true;
    const caller = context.switchToHttp().getRequest<Request>().caller;
    if (caller?.modules.some((m) => m.key === key)) return true;
    throw new NotFoundException('This module is switched off');
  }
}

function isPublic(reflector: Reflector, context: ExecutionContext): boolean {
  return (
    reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]) === true
  );
}

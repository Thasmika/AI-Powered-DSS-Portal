import {
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import type { ModuleKey, Permission } from '@dss/shared';
import type { Request } from 'express';
import type { Caller } from './caller.js';

export const IS_PUBLIC_KEY = 'isPublic';
export const PERMISSIONS_KEY = 'permissions';

/**
 * Marks a route (or a whole controller) as reachable without signing in.
 * Every other route needs a valid session (default deny, N-05).
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const IS_PASSIVE_KEY = 'isPassive';

/**
 * A route the web app calls by itself on a timer, such as the bell count. It needs a valid
 * session but is not activity, so it never keeps an idle session open (auth.idleTimeoutMinutes).
 */
export const Passive = () => SetMetadata(IS_PASSIVE_KEY, true);

/** The caller must hold every listed permission, otherwise 403. */
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export const MODULE_KEY = 'module';

/**
 * Marks a route (or a whole controller) as part of a business module. When the module is
 * switched off on Administration, Modules, the route answers 404 like a page that does not exist.
 */
export const ForModule = (key: ModuleKey) => SetMetadata(MODULE_KEY, key);

/** Injects the signed-in caller into a controller method. */
export const CurrentCaller = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const request = ctx.switchToHttp().getRequest<Request>();
  if (!request.caller) throw new UnauthorizedException();
  return request.caller;
});

export type { Caller };

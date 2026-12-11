import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { CsrfGuard, ModuleGuard, PermissionGuard, SessionGuard } from './guards.js';
import { PasswordService } from './password.service.js';
import { PortalSsoController } from './portal-sso.controller.js';
import { PortalSsoService } from './portal-sso.service.js';
import { SessionService } from './session.service.js';

/**
 * The four guards run on every route of the whole API, in this order:
 * session (who are you), cross-site header, module switched on, permission.
 */
@Module({
  controllers: [AuthController, PortalSsoController],
  providers: [
    AuthService,
    PasswordService,
    PortalSsoService,
    SessionService,
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: ModuleGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
  exports: [SessionService],
})
export class AuthModule {}

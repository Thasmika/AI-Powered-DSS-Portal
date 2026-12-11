import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';

/**
 * Module 3 of the EFL DSS Portal: the API also serves the built web app (apps/web/dist,
 * built with CT_BASE_PATH=/m3/) at basePath, so the portal only has to pass /m3 through.
 * Only used when WEB_DIST_DIR is set; on its own the web app is served by IIS as before.
 */
export function serveWebApp(
  app: NestExpressApplication,
  distDir: string,
  basePath: string,
  httpsOnly: boolean,
): void {
  const dir = resolve(distDir);
  const index = join(dir, 'index.html');
  if (!existsSync(index)) {
    Logger.warn(`WEB_DIST_DIR has no index.html (${dir}): build the web app first`, 'WebApp');
    return;
  }
  const base = `/${basePath.replace(/^\/+|\/+$/g, '')}`;

  // The same rules as the API, without upgrade-insecure-requests unless the site is on HTTPS:
  // over plain http on the office network that line would break every script and style.
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(httpsOnly ? ['upgrade-insecure-requests'] : []),
  ].join('; ');

  app.use(base, (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Content-Security-Policy', csp);
    next();
  });
  app.useStaticAssets(dir, { prefix: base, index: false, maxAge: '1h' });
  // Every other page address (e.g. /m3/sops/12) is the single-page app.
  app.use(base, (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(index);
  });
  Logger.log(`Web app served at ${base}/ from ${dir}`, 'WebApp');
}

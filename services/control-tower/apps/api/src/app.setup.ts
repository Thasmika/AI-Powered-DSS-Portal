import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { requestLogger } from './common/request-logger.middleware.js';

export const API_PREFIX = 'api';
export const DOCS_PATH = `${API_PREFIX}/docs`;

/**
 * Settings shared by the real server (main.ts) and the end-to-end tests,
 * so the tests check the same security headers and cookies as production.
 */
export function configureApp(
  app: INestApplication,
  options: { trustProxy?: string | number | null } = {},
): void {
  // Do not tell visitors which framework runs the server.
  (app as NestExpressApplication).disable('x-powered-by');

  // Behind IIS or another reverse proxy every request comes from the proxy's address, so the
  // sign-in limits and audit IP addresses would share one value without this (TRUST_PROXY).
  if (options.trustProxy != null) {
    (app as NestExpressApplication).set('trust proxy', options.trustProxy);
  }

  // Security headers on every response (N-08). The documentation page needs its own
  // scripts, so it gets the same headers without the content security policy.
  const strictHeaders = helmet();
  const docsHeaders = helmet({ contentSecurityPolicy: false });
  app.use((req: Request, res: Response, next: NextFunction) =>
    req.path.startsWith(`/${DOCS_PATH}`)
      ? docsHeaders(req, res, next)
      : strictHeaders(req, res, next),
  );

  // Reads the dss_session cookie into request.cookies.
  app.use(cookieParser());

  // Every API address starts with /api, e.g. /api/health
  app.setGlobalPrefix(API_PREFIX);

  app.use(requestLogger);
}

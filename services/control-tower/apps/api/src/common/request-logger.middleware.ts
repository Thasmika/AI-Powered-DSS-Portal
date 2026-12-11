import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const logger = new Logger('HTTP');

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const startedAt = Date.now();

  res.on('finish', () => {
    // The URL is logged without anything after "?" or "#", so codes in links never reach the log.
    const path = req.originalUrl.split('?')[0];
    const user = req.caller ? ` user=${req.caller.id}` : '';
    const message = `${req.method} ${path} ${res.statusCode} ${Date.now() - startedAt}ms${user}`;

    if (res.statusCode >= 500) {
      logger.error(message);
    } else if (res.statusCode >= 400) {
      logger.warn(message);
    } else {
      logger.log(message);
    }
  });

  next();
}

import { logger } from '../logger.js';
import type { JobHandler } from './context.js';

export const systemPing: JobHandler = async (payload) => {
  logger.info(`Ping received: ${JSON.stringify(payload)}`);

  if (
    typeof payload === 'object' &&
    payload !== null &&
    'fail' in payload &&
    payload.fail === true
  ) {
    throw new Error('Test failure requested by the job payload');
  }
};

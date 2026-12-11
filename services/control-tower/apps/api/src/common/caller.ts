import type { CurrentUser } from '@dss/shared';

/**
 * "Who is calling": attached to every request by the session guard, after the
 * session has been checked. Services use it for permission and scope checks.
 */
export interface Caller extends CurrentUser {
  sessionId: number;
}

declare global {
  // Express keeps its request type in a global namespace, so it is extended here.
  // oxlint-disable-next-line typescript/no-namespace
  namespace Express {
    interface Request {
      caller?: Caller;
    }
  }
}

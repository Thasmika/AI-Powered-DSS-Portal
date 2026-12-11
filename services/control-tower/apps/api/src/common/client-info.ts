import type { Request } from 'express';

export interface ClientInfo {
  ipAddress: string | null;
  userAgent: string | null;
}

/** IP address and browser of a request, cut to the column sizes in the database. */
export function clientInfo(request: Request): ClientInfo {
  return {
    ipAddress: request.ip?.slice(0, 45) ?? null,
    userAgent: request.get('user-agent')?.slice(0, 255) ?? null,
  };
}

/** Answer from GET /api/health */
export interface ApiHealth {
  status: 'ok';
  service: string;
  time: string;
  uptimeSeconds: number;
}

/** Answer from GET /api/health/db */
export interface DatabaseHealth {
  status: 'ok' | 'error';
  database: 'reachable' | 'unreachable';
  responseMs?: number;
}

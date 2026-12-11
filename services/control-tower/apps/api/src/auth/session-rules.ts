/**
 * Pure rules for whether a session is still valid (Step 2 guide section 9.2, D1).
 * Kept free of the database so they can be unit-tested with fixed times.
 */

export type SessionState = 'ACTIVE' | 'ENDED' | 'EXPIRED' | 'IDLE';

/** Only update lastSeenAt once a minute, not on every request. */
export const TOUCH_INTERVAL_MS = 60_000;

export function sessionState(
  session: { endedAt: Date | null; expiresAt: Date; lastSeenAt: Date },
  now: Date,
  idleTimeoutMinutes: number,
): SessionState {
  if (session.endedAt) return 'ENDED';
  if (now.getTime() >= session.expiresAt.getTime()) return 'EXPIRED';
  if (now.getTime() - session.lastSeenAt.getTime() >= idleTimeoutMinutes * 60_000) return 'IDLE';
  return 'ACTIVE';
}

export function needsTouch(lastSeenAt: Date, now: Date): boolean {
  return now.getTime() - lastSeenAt.getTime() >= TOUCH_INTERVAL_MS;
}

export function sessionExpiry(createdAt: Date, maxSessionHours: number): Date {
  return new Date(createdAt.getTime() + maxSessionHours * 3_600_000);
}

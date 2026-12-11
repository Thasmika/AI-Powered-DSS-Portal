import type { CookieOptions } from 'express';

export const SESSION_COOKIE = 'dss_session';

/**
 * HttpOnly: page scripts cannot read it. SameSite strict: other sites cannot send it.
 * Secure: only sent over HTTPS (COOKIE_SECURE=true on the test and live servers).
 * No maxAge, so the browser forgets it when closed; the server enforces the real limits.
 */
export function sessionCookieOptions(secure: boolean): CookieOptions {
  return { httpOnly: true, sameSite: 'strict', secure, path: '/' };
}

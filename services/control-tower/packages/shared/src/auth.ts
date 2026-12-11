import { z } from 'zod';
import type { Permission, RoleKey, TeamKey } from './access.js';
import { PASSWORD_MAX_LENGTH } from './password-rule.js';

/**
 * Request and response shapes for sign-in (Step 2 guide section 10, N-14).
 * The same schemas validate the web forms and the API requests.
 */

/** Trimmed and lower-cased, so "Name@EFL.global " and "name@efl.global" are one account (N-16). */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ message: 'Enter a valid e-mail address' }));

export const loginRequestSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password').max(128),
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

/** Invite and reset codes are 43 characters of base64url text (Step 2 guide 7.2). */
export const linkTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, 'This link is not complete. Open it again from the e-mail');

export const checkLinkRequestSchema = z.strictObject({ token: linkTokenSchema });
export type CheckLinkRequest = z.infer<typeof checkLinkRequestSchema>;

export type CheckLinkResponse =
  | { valid: false }
  | {
      valid: true;
      purpose: 'INVITE' | 'RESET';
      /** For example sh****@efl.global, so the person knows which account the link is for. */
      maskedEmail: string;
      passwordMinLength: number;
    };

/** The full password rule is checked by the server with checkPassword(), which needs the e-mail. */
export const setPasswordRequestSchema = z.strictObject({
  token: linkTokenSchema,
  password: z.string().min(1, 'Enter a password').max(PASSWORD_MAX_LENGTH),
});
export type SetPasswordRequest = z.infer<typeof setPasswordRequestSchema>;

export const forgotPasswordRequestSchema = z.strictObject({ email: emailSchema });
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;

export const changePasswordRequestSchema = z.strictObject({
  currentPassword: z.string().min(1, 'Enter your current password').max(PASSWORD_MAX_LENGTH),
  newPassword: z.string().min(1, 'Enter a new password').max(PASSWORD_MAX_LENGTH),
});
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

/** The same answer whether or not the account exists (section 9.5). */
export const FORGOT_PASSWORD_MESSAGE =
  'If an account exists for this e-mail, a reset link has been sent.';

/** "sample@efl.global" becomes "sa****@efl.global". */
export function maskEmail(email: string): string {
  const [name = '', domain = ''] = email.split('@');
  return `${name.slice(0, 2)}****@${domain}`;
}

/** The signed-in person, as returned by POST /api/auth/login and GET /api/auth/me. */
export interface CurrentUser {
  id: number;
  email: string;
  fullName: string;
  team: { key: TeamKey; name: string };
  roles: RoleKey[];
  permissions: Permission[];
  /** True when the person sees every warehouse; warehouses then lists all of them. */
  allWarehouses: boolean;
  warehouses: { id: number; code: string; name: string }[];
  /** Warehouses where this person is Site Head (stage 5 acknowledgement, Step 7). */
  siteHeadOf: { id: number; code: string; name: string }[];
  /** Report keys this person may export (role defaults + GRANT - REVOKE). */
  reports: string[];
  /** Enabled modules for the left navigation (PLT-02). */
  modules: { key: string; name: string }[];
}

/** GET /api/auth/session: when the session ends, so the browser can warn first. */
export interface SessionTiming {
  /** The idle end or the maximum length, whichever comes first. */
  endsAt: string;
  /** The maximum length; using the system does not move it. */
  expiresAt: string;
  /** Server time, so a wrong PC clock does not shift the warning. */
  now: string;
}

/** Warn this many minutes before the session ends. */
export const SESSION_WARNING_MINUTES = 5;

/** The header every POST, PUT, PATCH and DELETE must carry (CSRF protection, D8). */
export const CSRF_HEADER = 'X-DSS-Request';

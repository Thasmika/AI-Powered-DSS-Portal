import { checkPassword } from '@dss/shared';

/** True when the new password passes the rule and both boxes match. */
export function passwordReady(password: string, confirm: string, email: string, minLength: number) {
  return checkPassword(password, { email, minLength }).length === 0 && password === confirm;
}

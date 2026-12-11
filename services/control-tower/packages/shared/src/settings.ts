import { z } from 'zod';
import { PERMISSIONS } from './access.js';

/**
 * Values the administrator can change without a code release (N-01, D2).
 * The seed writes these defaults into the settings table; the code always
 * reads the table and falls back to these values only if a row is missing
 * or outside its limits. Every setting is a number; yes/no settings use 1 and 0.
 */

export const SETTING_KEYS = {
  AUTH_IDLE_TIMEOUT_MINUTES: 'auth.idleTimeoutMinutes',
  AUTH_MAX_SESSION_HOURS: 'auth.maxSessionHours',
  AUTH_LOCK_AFTER_FAILURES: 'auth.lockAfterFailures',
  AUTH_LOCK_MINUTES: 'auth.lockMinutes',
  AUTH_INVITE_LINK_HOURS: 'auth.inviteLinkHours',
  AUTH_RESET_LINK_MINUTES: 'auth.resetLinkMinutes',
  AUTH_RESET_REQUESTS_PER_HOUR: 'auth.resetRequestsPerHour',
  AUTH_PASSWORD_MIN_LENGTH: 'auth.passwordMinLength',
  FILES_MAX_SIZE_MB: 'files.maxSizeMb',
  SLA_AWAITING_COUNTS: 'sla.awaitingCounts',
  SLA_DUE_SOON_DAYS: 'sla.dueSoonDays',
  SLA_LONG_WAITING_DAYS: 'sla.longWaitingDays',
  SLA_ESCALATION_DAYS: 'sla.escalationDays',
  SLA_ADDENDUM_PENDING_DAYS: 'sla.addendumPendingDays',
  SESSIONS_KEEP_DAYS: 'sessions.keepDays',
  REPORTS_WEEKLY_DAY: 'reports.weeklyDay',
  REPORTS_WEEKLY_HOUR: 'reports.weeklyHour',
} as const;

export type SettingKey = (typeof SETTING_KEYS)[keyof typeof SETTING_KEYS];

export const SLA_SETTING_GROUP = 'SLA';

/** The administrator changes every setting; the DSS Manager changes the SLA group (B-23). */
export function canChangeSettingGroup(permissions: readonly string[], group: string): boolean {
  if (permissions.includes(PERMISSIONS.SETTINGS_MANAGE)) return true;
  return group === SLA_SETTING_GROUP && permissions.includes(PERMISSIONS.SLA_SETTINGS_MANAGE);
}

export interface SettingDefinition {
  key: SettingKey;
  /** Heading on the settings screen. */
  group: string;
  defaultValue: number;
  min: number;
  max: number;
  /** Shown after the value, for example "minutes". Empty for yes/no settings. */
  unit: string;
  description: string;
}

export const SETTINGS: readonly SettingDefinition[] = [
  {
    key: SETTING_KEYS.AUTH_IDLE_TIMEOUT_MINUTES,
    group: 'Sign-in and sessions',
    defaultValue: 480,
    min: 5,
    max: 1440,
    unit: 'minutes',
    description: 'Session ends after this many minutes without activity',
  },
  {
    key: SETTING_KEYS.AUTH_MAX_SESSION_HOURS,
    group: 'Sign-in and sessions',
    defaultValue: 24,
    min: 1,
    max: 72,
    unit: 'hours',
    description: 'Session ends this many hours after sign-in, whatever the activity',
  },
  {
    key: SETTING_KEYS.AUTH_LOCK_AFTER_FAILURES,
    group: 'Sign-in and sessions',
    defaultValue: 5,
    min: 3,
    max: 20,
    unit: 'attempts',
    description: 'Wrong passwords in a row before the account is locked',
  },
  {
    key: SETTING_KEYS.AUTH_LOCK_MINUTES,
    group: 'Sign-in and sessions',
    defaultValue: 15,
    min: 1,
    max: 1440,
    unit: 'minutes',
    description: 'How long a locked account stays locked',
  },
  {
    key: SETTING_KEYS.AUTH_INVITE_LINK_HOURS,
    group: 'Links and passwords',
    defaultValue: 72,
    min: 1,
    max: 336,
    unit: 'hours',
    description: 'How long an invite link stays valid',
  },
  {
    key: SETTING_KEYS.AUTH_RESET_LINK_MINUTES,
    group: 'Links and passwords',
    defaultValue: 60,
    min: 10,
    max: 1440,
    unit: 'minutes',
    description: 'How long a password reset link stays valid',
  },
  {
    key: SETTING_KEYS.AUTH_RESET_REQUESTS_PER_HOUR,
    group: 'Links and passwords',
    defaultValue: 3,
    min: 1,
    max: 20,
    unit: 'e-mails',
    description: 'Password reset e-mails per account per hour',
  },
  {
    key: SETTING_KEYS.AUTH_PASSWORD_MIN_LENGTH,
    group: 'Links and passwords',
    defaultValue: 12,
    min: 12,
    max: 64,
    unit: 'characters',
    description: 'Minimum password length (never below 12, D3)',
  },
  {
    key: SETTING_KEYS.FILES_MAX_SIZE_MB,
    group: 'Files',
    defaultValue: 25,
    min: 1,
    max: 100,
    unit: 'MB',
    description: 'Largest file that can be uploaded',
  },
  {
    key: SETTING_KEYS.SLA_AWAITING_COUNTS,
    group: 'SLA',
    defaultValue: 0,
    min: 0,
    max: 1,
    unit: '0 or 1',
    description:
      '1 = "Awaiting input" time counts toward the SLA; 0 = it does not. New workflows only',
  },
  {
    key: SETTING_KEYS.SLA_DUE_SOON_DAYS,
    group: 'SLA',
    defaultValue: 2,
    min: 1,
    max: 30,
    unit: 'SLA days',
    description: 'A stage shows "Due soon" this many SLA days before its due date',
  },
  {
    key: SETTING_KEYS.SLA_LONG_WAITING_DAYS,
    group: 'SLA',
    defaultValue: 3,
    min: 1,
    max: 60,
    unit: 'SLA days',
    description: 'The team lead gets a long-waiting notice this many SLA days past the due date',
  },
  {
    key: SETTING_KEYS.SLA_ESCALATION_DAYS,
    group: 'SLA',
    defaultValue: 5,
    min: 1,
    max: 60,
    unit: 'SLA days',
    description: 'The department head gets an escalation this many SLA days past the due date',
  },
  {
    key: SETTING_KEYS.SLA_ADDENDUM_PENDING_DAYS,
    group: 'SLA',
    defaultValue: 10,
    min: 1,
    max: 120,
    unit: 'SLA days',
    description:
      'A reminder goes out when the addendum is still pending this long after publishing, and again every time this many SLA days pass',
  },
  {
    key: SETTING_KEYS.REPORTS_WEEKLY_DAY,
    group: 'Weekly management PDF',
    defaultValue: 1,
    min: 1,
    max: 7,
    unit: '1 = Monday, 7 = Sunday',
    description:
      'The day the weekly management PDF is made and sent to the DSS Manager and the people on the weekly report list',
  },
  {
    key: SETTING_KEYS.REPORTS_WEEKLY_HOUR,
    group: 'Weekly management PDF',
    defaultValue: 8,
    min: 0,
    max: 23,
    unit: 'hour, Sri Lanka time',
    description: 'The hour the weekly management PDF is made',
  },
];

/** Uploads above this are refused before the setting is read; it is the highest allowed setting. */
export const FILE_SIZE_HARD_LIMIT_MB = 100;

export function settingDefinition(key: string): SettingDefinition | undefined {
  return SETTINGS.find((setting) => setting.key === key);
}

export function defaultSettingValue(key: SettingKey): number {
  const found = settingDefinition(key);
  if (!found) throw new Error(`Unknown setting ${key}`);
  return found.defaultValue;
}

/** The stored value when it is a number within the limits, otherwise the default. */
export function effectiveSettingValue(key: SettingKey, stored: unknown): number {
  const definition = settingDefinition(key);
  if (!definition) throw new Error(`Unknown setting ${key}`);
  const value = typeof stored === 'number' ? stored : Number(stored);
  if (stored === null || stored === undefined || !Number.isFinite(value)) {
    return definition.defaultValue;
  }
  return value >= definition.min && value <= definition.max ? value : definition.defaultValue;
}

/** Checks a new value against the setting's limits; returns the problem or null. */
export function settingValueProblem(key: string, value: number): string | null {
  const definition = settingDefinition(key);
  if (!definition) return 'Unknown setting';
  if (!Number.isFinite(value)) return 'Enter a number';
  if (value < definition.min || value > definition.max) {
    return `Enter a value from ${definition.min} to ${definition.max}`;
  }
  return null;
}

export const updateSettingRequestSchema = z.strictObject({
  value: z.number({ error: 'Enter a number' }),
});
export type UpdateSettingRequest = z.infer<typeof updateSettingRequestSchema>;

export interface SettingView extends SettingDefinition {
  value: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

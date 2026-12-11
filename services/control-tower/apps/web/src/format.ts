import { ROLES, type RoleKey } from '@dss/shared';

const dateTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Colombo',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Times are stored in UTC and always shown in Sri Lanka time. */
export function formatDateTime(value: string | Date | null | undefined, empty = 'Not yet'): string {
  if (!value) return empty;
  return dateTime.format(typeof value === 'string' ? new Date(value) : value);
}

const dateOnly = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Colombo',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/** The Sri Lanka day of a stored time, without the time: "3 Jan 2026". */
export function formatDate(value: string | Date | null | undefined, empty = 'Not yet'): string {
  if (!value) return empty;
  return dateOnly.format(typeof value === 'string' ? new Date(value) : value);
}

const day = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/** A calendar day stored as YYYY-MM-DD, for example a holiday: "Sat 3 Jan 2026". */
export function formatDay(key: string): string {
  return day.format(new Date(`${key}T00:00:00Z`));
}

/** 2048 gives "2 KB", 5_300_000 gives "5.1 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function roleName(key: RoleKey): string {
  return ROLES.find((role) => role.key === key)?.name ?? key;
}

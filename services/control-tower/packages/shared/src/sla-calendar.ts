/**
 * The SLA day (Decision Log C-20): one SLA day is 24 hours of working-day time.
 * Saturdays, Sundays and holidays do not count, so a 1-day stage started on
 * Friday at 15:00 is due on Monday at 15:00.
 *
 * A stage that starts on a weekend or holiday counts from 00:00 of the next
 * working day. All six warehouses use Asia/Colombo (C-14), which has no
 * daylight saving, so a fixed offset is exact.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Sri Lanka time is UTC + 5:30 all year. */
export const COLOMBO_OFFSET_MINUTES = 330;

/** A holiday list as "YYYY-MM-DD" days in local time. */
export type HolidaySet = ReadonlySet<string>;

export interface CalendarOptions {
  holidays: HolidaySet;
  offsetMinutes?: number;
}

function offsetMs(options: CalendarOptions): number {
  return (options.offsetMinutes ?? COLOMBO_OFFSET_MINUTES) * 60_000;
}

/** Local midnight of the day that contains the local time value. Local values are UTC-shaped numbers. */
function startOfLocalDay(local: number): number {
  return Math.floor(local / DAY_MS) * DAY_MS;
}

/** "YYYY-MM-DD" of a local time value. */
export function localDateKey(local: number): string {
  return new Date(local).toISOString().slice(0, 10);
}

/** The local calendar day of a moment, as "YYYY-MM-DD". */
export function dateKeyOf(moment: Date, offsetMinutes = COLOMBO_OFFSET_MINUTES): string {
  return localDateKey(moment.getTime() + offsetMinutes * 60_000);
}

function isWorkingLocalDay(dayStart: number, holidays: HolidaySet): boolean {
  const weekday = new Date(dayStart).getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  return !holidays.has(localDateKey(dayStart));
}

/** True when the local day of this moment is Monday to Friday and not a holiday. */
export function isWorkingDay(moment: Date, options: CalendarOptions): boolean {
  return isWorkingLocalDay(startOfLocalDay(moment.getTime() + offsetMs(options)), options.holidays);
}

/** At most this many days are searched, so a bad holiday list cannot loop for ever. */
const MAX_DAYS = 3660;

/**
 * The moment a stage is due: `days` SLA days of working-day time after `start`.
 * Fractions are allowed (0.5 is 12 working hours).
 */
export function addSlaDays(start: Date, days: number, options: CalendarOptions): Date {
  if (!Number.isFinite(days) || days < 0) throw new Error('SLA days must be zero or more');
  const offset = offsetMs(options);
  let cursor = start.getTime() + offset;
  let remaining = days * DAY_MS;

  for (let i = 0; i < MAX_DAYS; i++) {
    const dayStart = startOfLocalDay(cursor);
    if (isWorkingLocalDay(dayStart, options.holidays)) {
      const available = dayStart + DAY_MS - cursor;
      if (remaining <= available) return new Date(cursor + remaining - offset);
      remaining -= available;
    }
    cursor = dayStart + DAY_MS;
  }
  throw new Error('No working day found within ten years');
}

/** Working-day time between two moments, in milliseconds (0 when end is before start). */
export function workingMsBetween(start: Date, end: Date, options: CalendarOptions): number {
  const offset = offsetMs(options);
  let cursor = start.getTime() + offset;
  const stop = end.getTime() + offset;
  let total = 0;

  for (let i = 0; cursor < stop && i < MAX_DAYS * 2; i++) {
    const dayStart = startOfLocalDay(cursor);
    const dayEnd = Math.min(dayStart + DAY_MS, stop);
    if (isWorkingLocalDay(dayStart, options.holidays)) total += dayEnd - cursor;
    cursor = dayStart + DAY_MS;
  }
  return total;
}

/** Working-day time between two moments, in SLA days. */
export function slaDaysBetween(start: Date, end: Date, options: CalendarOptions): number {
  return workingMsBetween(start, end, options) / DAY_MS;
}

/** The first working day on or after the local day of `from`, as "YYYY-MM-DD". */
export function nextWorkingDay(from: Date, options: CalendarOptions): string {
  const offset = offsetMs(options);
  let dayStart = startOfLocalDay(from.getTime() + offset);
  for (let i = 0; i < MAX_DAYS; i++) {
    if (isWorkingLocalDay(dayStart, options.holidays)) return localDateKey(dayStart);
    dayStart += DAY_MS;
  }
  throw new Error('No working day found within ten years');
}

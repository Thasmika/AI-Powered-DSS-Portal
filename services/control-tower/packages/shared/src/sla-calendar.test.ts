import { describe, expect, it } from 'vitest';
import {
  addSlaDays,
  dateKeyOf,
  isWorkingDay,
  nextWorkingDay,
  slaDaysBetween,
  workingMsBetween,
} from './sla-calendar.js';

/** Sri Lanka local time written as text, turned into the real moment. */
const lk = (local: string) => new Date(`${local}+05:30`);
const none = { holidays: new Set<string>() };

describe('addSlaDays (C-20)', () => {
  it('Friday 15:00 plus 1 day is Monday 15:00', () => {
    // 20 November 2026 is a Friday.
    expect(addSlaDays(lk('2026-11-20T15:00:00'), 1, none)).toEqual(lk('2026-11-23T15:00:00'));
  });

  it('stays inside the week when there is no weekend in between', () => {
    expect(addSlaDays(lk('2026-11-16T09:30:00'), 3, none)).toEqual(lk('2026-11-19T09:30:00'));
  });

  it('skips a holiday as well as the weekend', () => {
    const options = { holidays: new Set(['2026-11-23']) };
    expect(addSlaDays(lk('2026-11-20T15:00:00'), 1, options)).toEqual(lk('2026-11-24T15:00:00'));
  });

  it('skips several holidays in a row', () => {
    const options = { holidays: new Set(['2026-12-24', '2026-12-25']) };
    // Wednesday 23 Dec 10:00 + 2 days: rest of 23rd (14 h), then Monday 28th (24 h), then 10 h of the 29th.
    expect(addSlaDays(lk('2026-12-23T10:00:00'), 2, options)).toEqual(lk('2026-12-29T10:00:00'));
  });

  it('crosses the year end', () => {
    const options = { holidays: new Set(['2027-01-01']) };
    expect(addSlaDays(lk('2026-12-31T12:00:00'), 1, options)).toEqual(lk('2027-01-04T12:00:00'));
  });

  it('starts counting at 00:00 of the next working day when started on a weekend', () => {
    expect(addSlaDays(lk('2026-11-21T11:00:00'), 1, none)).toEqual(lk('2026-11-24T00:00:00'));
  });

  it('handles fractions and zero', () => {
    expect(addSlaDays(lk('2026-11-16T08:00:00'), 0.5, none)).toEqual(lk('2026-11-16T20:00:00'));
    expect(addSlaDays(lk('2026-11-16T08:00:00'), 0, none)).toEqual(lk('2026-11-16T08:00:00'));
  });

  it('refuses negative days', () => {
    expect(() => addSlaDays(lk('2026-11-16T08:00:00'), -1, none)).toThrow();
  });
});

describe('working time between two moments', () => {
  it('counts only working-day time', () => {
    const days = slaDaysBetween(lk('2026-11-20T15:00:00'), lk('2026-11-23T15:00:00'), none);
    expect(days).toBe(1);
  });

  it('is zero over a weekend and when the end is first', () => {
    expect(workingMsBetween(lk('2026-11-21T00:00:00'), lk('2026-11-23T00:00:00'), none)).toBe(0);
    expect(workingMsBetween(lk('2026-11-23T00:00:00'), lk('2026-11-21T00:00:00'), none)).toBe(0);
  });

  it('is the inverse of addSlaDays', () => {
    const options = { holidays: new Set(['2026-12-25']) };
    const start = lk('2026-12-22T13:45:00');
    const due = addSlaDays(start, 7, options);
    expect(slaDaysBetween(start, due, options)).toBeCloseTo(7, 10);
  });
});

describe('working days', () => {
  it('knows weekends and holidays in Sri Lanka time', () => {
    expect(isWorkingDay(lk('2026-11-20T23:59:00'), none)).toBe(true);
    expect(isWorkingDay(lk('2026-11-21T00:01:00'), none)).toBe(false);
    expect(isWorkingDay(lk('2026-11-23T10:00:00'), { holidays: new Set(['2026-11-23']) })).toBe(
      false,
    );
  });

  it('uses the local day, not the UTC day', () => {
    // 00:30 on Saturday in Colombo is still Friday in UTC.
    expect(dateKeyOf(lk('2026-11-21T00:30:00'))).toBe('2026-11-21');
  });

  it('finds the next working day', () => {
    expect(nextWorkingDay(lk('2026-11-21T10:00:00'), { holidays: new Set(['2026-11-23']) })).toBe(
      '2026-11-24',
    );
    expect(nextWorkingDay(lk('2026-11-18T10:00:00'), none)).toBe('2026-11-18');
  });
});

import { needsTouch, sessionExpiry, sessionState } from './session-rules.js';

const start = new Date('2026-11-12T03:00:00Z');
const minutes = (n: number) => new Date(start.getTime() + n * 60_000);

describe('sessionState', () => {
  const fresh = { endedAt: null, expiresAt: sessionExpiry(start, 10), lastSeenAt: start };

  it('is active while used within the idle time', () => {
    expect(sessionState(fresh, minutes(29), 30)).toBe('ACTIVE');
  });

  it('ends after 30 idle minutes', () => {
    expect(sessionState(fresh, minutes(30), 30)).toBe('IDLE');
  });

  it('ends after 10 hours even if used all the time', () => {
    const busy = { ...fresh, lastSeenAt: minutes(599) };
    expect(sessionState(busy, minutes(600), 30)).toBe('EXPIRED');
  });

  it('stays ended once ended', () => {
    expect(sessionState({ ...fresh, endedAt: minutes(1) }, minutes(2), 30)).toBe('ENDED');
  });
});

describe('needsTouch', () => {
  it('updates lastSeenAt at most once a minute', () => {
    expect(needsTouch(start, new Date(start.getTime() + 59_000))).toBe(false);
    expect(needsTouch(start, minutes(1))).toBe(true);
  });
});

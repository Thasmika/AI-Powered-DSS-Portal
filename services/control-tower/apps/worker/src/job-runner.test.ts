import { describe, expect, it } from 'vitest';
import { retryDelayMs } from './job-runner.js';

describe('retryDelayMs', () => {
  it('waits 30 seconds after the first failure', () => {
    expect(retryDelayMs(1)).toBe(30_000);
  });

  it('doubles the wait after each failure', () => {
    expect(retryDelayMs(2)).toBe(60_000);
    expect(retryDelayMs(3)).toBe(120_000);
    expect(retryDelayMs(4)).toBe(240_000);
  });

  it('never waits more than 30 minutes', () => {
    expect(retryDelayMs(20)).toBe(30 * 60_000);
  });
});

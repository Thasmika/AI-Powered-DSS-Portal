/**
 * Small in-memory request counter (N-10). Enough for one API process and about
 * 10 concurrent users. If the API ever runs as several processes, replace it
 * with @nestjs/throttler and a shared store.
 */
export class FixedWindowLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Counts one request for the key. Returns false when the limit is exceeded. */
  hit(key: string, now = Date.now()): boolean {
    const current = this.windows.get(key);
    if (!current || current.resetAt <= now) {
      this.windows.set(key, { count: 1, resetAt: now + this.windowMs });
      this.removeExpired(now);
      return true;
    }
    current.count++;
    return current.count <= this.limit;
  }

  private removeExpired(now: number): void {
    if (this.windows.size < 1000) return;
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }
  }
}

/** True when a database write failed on a unique index, for example two people saving the same slot at once. */
export function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

// P2034: write conflict or deadlock. P2028: no free connection in time, or the transaction expired.
const TRANSIENT_CODES = new Set(['P2034', 'P2028']);
// MySQL 1205: lock wait timeout. 1213: deadlock.
const TRANSIENT_MYSQL_CODES = new Set(['1205', '1213']);

/**
 * True when a transaction failed only because of timing, for example a deadlock with the
 * worker's virus check. The database rolled the attempt back, so it is safe to run again.
 */
export function isTransientTransactionError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as {
    code?: unknown;
    message?: unknown;
    meta?: { driverAdapterError?: { cause?: { kind?: unknown; originalCode?: string | number } } };
  };
  if (typeof e.code === 'string' && TRANSIENT_CODES.has(e.code)) return true;
  const cause = e.meta?.driverAdapterError?.cause;
  if (cause?.kind === 'TransactionWriteConflict') return true;
  if (cause?.originalCode !== undefined && TRANSIENT_MYSQL_CODES.has(String(cause.originalCode))) {
    return true;
  }
  return typeof e.message === 'string' && /deadlock|lock wait timeout/i.test(e.message);
}

/** Runs a transaction again, up to `attempts` times in all, when it failed only because of timing. */
export async function withTransactionRetry<T>(
  run: () => Promise<T>,
  attempts = 3,
  delayMs = 100,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= attempts || !isTransientTransactionError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
}

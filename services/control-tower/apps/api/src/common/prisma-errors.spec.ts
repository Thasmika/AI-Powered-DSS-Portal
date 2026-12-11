import { isTransientTransactionError, withTransactionRetry } from './prisma-errors.js';

const deadlock = {
  code: 'P2034',
  message: 'Transaction failed due to a write conflict or a deadlock',
};

describe('isTransientTransactionError', () => {
  it('knows deadlocks, lock waits and a busy connection pool', () => {
    expect(isTransientTransactionError(deadlock)).toBe(true);
    expect(isTransientTransactionError({ code: 'P2028' })).toBe(true);
    expect(
      isTransientTransactionError({
        meta: { driverAdapterError: { cause: { originalCode: '1213' } } },
      }),
    ).toBe(true);
    expect(
      isTransientTransactionError({
        meta: { driverAdapterError: { cause: { kind: 'TransactionWriteConflict' } } },
      }),
    ).toBe(true);
    expect(
      isTransientTransactionError(
        new Error('Lock wait timeout exceeded; try restarting transaction'),
      ),
    ).toBe(true);
  });

  it('leaves other errors alone', () => {
    expect(isTransientTransactionError({ code: 'P2002' })).toBe(false);
    expect(isTransientTransactionError(new Error('Choose active users only'))).toBe(false);
    expect(isTransientTransactionError(null)).toBe(false);
  });
});

describe('withTransactionRetry', () => {
  it('runs again after a deadlock and returns the result', async () => {
    let calls = 0;
    const result = await withTransactionRetry(
      async () => {
        calls++;
        if (calls === 1) throw deadlock;
        return 'done';
      },
      3,
      0,
    );
    expect(result).toBe('done');
    expect(calls).toBe(2);
  });

  it('gives up after the last attempt', async () => {
    let calls = 0;
    const run = withTransactionRetry(
      async () => {
        calls++;
        throw deadlock;
      },
      3,
      0,
    );
    await expect(run).rejects.toBe(deadlock);
    expect(calls).toBe(3);
  });

  it('does not repeat an error that is not about timing', async () => {
    let calls = 0;
    const stale = new Error('Someone else changed this workflow');
    const run = withTransactionRetry(
      async () => {
        calls++;
        throw stale;
      },
      3,
      0,
    );
    await expect(run).rejects.toBe(stale);
    expect(calls).toBe(1);
  });
});

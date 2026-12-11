import type { Job, PrismaClient } from '@dss/db';
import { handlers, type JobContext } from './handlers/index.js';
import { logger } from './logger.js';
import { ensureRecurringJobs } from './recurring.js';

/** A job left RUNNING longer than this is assumed to belong to a crashed worker. */
const STALE_LOCK_MINUTES = 10;

/** How often the loop checks whether a recurring job is due. */
const SCHEDULE_EVERY_MS = 60_000;

/** Wait before retry: 30 s, 1 min, 2 min, 4 min ... never more than 30 min. */
export function retryDelayMs(attempt: number): number {
  return Math.min(30_000 * 2 ** (attempt - 1), 30 * 60_000);
}

export interface RunnerOptions {
  workerId: string;
  pollIntervalMs: number;
  context: JobContext;
}

export class JobRunner {
  private stopping = false;
  private wakeUp: (() => void) | null = null;
  private lastScheduledAt = 0;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly options: RunnerOptions,
  ) {}

  stop(): void {
    this.stopping = true;
    this.wakeUp?.(); // end the current wait immediately
  }

  /** Waits between checks, but can be cut short by stop(). */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.wakeUp = null;
        resolve();
      }, ms);
      this.wakeUp = () => {
        clearTimeout(timer);
        this.wakeUp = null;
        resolve();
      };
    });
  }

  async run(): Promise<void> {
    logger.info(
      `Worker ${this.options.workerId} started, checking for jobs every ${this.options.pollIntervalMs} ms`,
    );

    while (!this.stopping) {
      try {
        await this.scheduleRecurring();
        await this.recoverStaleJobs();
        const job = await this.claimNextJob();
        if (job) {
          await this.process(job);
          continue; // look for the next job straight away
        }
      } catch (error) {
        logger.error('Unexpected error in the worker loop', error);
      }
      await this.sleep(this.options.pollIntervalMs);
    }
  }

  /** Queues the SLA scan and the session cleanup when their slot comes round (Step 8). */
  private async scheduleRecurring(): Promise<void> {
    if (Date.now() - this.lastScheduledAt < SCHEDULE_EVERY_MS) return;
    this.lastScheduledAt = Date.now();
    await ensureRecurringJobs(this.prisma);
  }

  /** Point 4: put jobs from a crashed worker back in the queue. */
  private async recoverStaleJobs(): Promise<void> {
    const cutoff = new Date(Date.now() - STALE_LOCK_MINUTES * 60_000);
    const result = await this.prisma.job.updateMany({
      where: { status: 'RUNNING', lockedAt: { lt: cutoff } },
      data: { status: 'PENDING', lockedAt: null, lockedBy: null },
    });
    if (result.count > 0) {
      logger.warn(`Recovered ${result.count} job(s) left RUNNING by a stopped worker`);
    }
  }

  /**
   * Point 2: claim one waiting job.
   * The update only succeeds if the job is still PENDING, so if two workers
   * pick the same job at the same moment, only one of them gets it.
   */
  private async claimNextJob(): Promise<Job | null> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = await this.prisma.job.findFirst({
        where: { status: 'PENDING', runAt: { lte: new Date() } },
        orderBy: [{ runAt: 'asc' }, { id: 'asc' }],
      });
      if (!candidate) return null;

      const claimed = await this.prisma.job.updateMany({
        where: { id: candidate.id, status: 'PENDING' },
        data: {
          status: 'RUNNING',
          lockedAt: new Date(),
          lockedBy: this.options.workerId,
          attempts: { increment: 1 },
        },
      });

      if (claimed.count === 1) {
        return this.prisma.job.findUnique({ where: { id: candidate.id } });
      }
      // Another worker took it first: try the next one
    }
    return null;
  }

  /** Points 2 and 3: run the job, then mark it DONE, retry later, or FAILED. */
  private async process(job: Job): Promise<void> {
    const handler = handlers[job.type];

    if (!handler) {
      await this.prisma.job.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          lockedAt: null,
          lockedBy: null,
          lastError: `No handler for job type "${job.type}"`,
        },
      });
      logger.error(`Job ${job.id}: unknown type "${job.type}", marked FAILED`);
      return;
    }

    const startedAt = Date.now();
    try {
      await handler(job.payload, this.options.context);
      await this.prisma.job.update({
        where: { id: job.id },
        data: { status: 'DONE', lockedAt: null, lockedBy: null, lastError: null },
      });
      logger.info(`Job ${job.id} (${job.type}) done in ${Date.now() - startedAt} ms`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const canRetry = job.attempts < job.maxAttempts;

      await this.prisma.job.update({
        where: { id: job.id },
        data: canRetry
          ? {
              status: 'PENDING',
              runAt: new Date(Date.now() + retryDelayMs(job.attempts)),
              lockedAt: null,
              lockedBy: null,
              lastError: message,
            }
          : { status: 'FAILED', lockedAt: null, lockedBy: null, lastError: message },
      });

      if (canRetry) {
        logger.warn(
          `Job ${job.id} (${job.type}) failed on attempt ${job.attempts} of ${job.maxAttempts}, will retry: ${message}`,
        );
      } else {
        logger.error(
          `Job ${job.id} (${job.type}) failed permanently after ${job.attempts} attempts: ${message}`,
        );
      }
    }
  }
}

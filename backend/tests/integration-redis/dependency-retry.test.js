// Purpose: F8 on real BullMQ and Redis: a job hitting a dependency outage is retried with growing delays and completes once the dependency returns; a rejected request is dead-lettered after one attempt; an outage longer than the window is dead-lettered when the window is spent. The policy is scaled down (milliseconds) so the test is fast; the production numbers are in retryPolicy.js.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { DeadLetterRecord } from '../../src/queues/models.js';
import { createRetryPolicy } from '../../src/queues/retryPolicy.js';
import { DependencyError } from '../../src/utils/errors.js';
import { createWorkerRuntime } from '../../src/worker.js';

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const retryPolicy = createRetryPolicy({
  dependency: { baseDelayMs: 100, maxDelayMs: 400, maxAttempts: 4 },
});
const outage = () => new DependencyError('ml', 'ML unreachable', { retryable: true });

/** @param {() => Promise<boolean>} done */
async function waitFor(done, ms = 15000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await done()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timed out');
}

describe('dependency-aware retries on BullMQ (F8)', () => {
  it('retries an outage with growing delays, completes when the dependency returns, and dead-letters nothing', async () => {
    /** @type {number[]} */
    const startedAt = [];
    const runtime = createWorkerRuntime({
      config: { REDIS_URL },
      pollIntervalMs: 0,
      retryPolicy,
      handlers: {
        'test.ml_flaky': async () => {
          startedAt.push(Date.now());
          if (startedAt.length < 3) throw outage();
          return { ok: true };
        },
      },
    });
    try {
      const orgId = new mongoose.Types.ObjectId().toString();
      const job = await runtime.workflowsQueue.add('test.ml_flaky', {
        orgId,
        idempotencyKey: `flaky-${Date.now()}`,
      });
      await waitFor(
        async () => (await runtime.workflowsQueue.getJobState(String(job.id))) === 'completed'
      );
      expect(startedAt).toHaveLength(3);
      const gaps = [startedAt[1] - startedAt[0], startedAt[2] - startedAt[1]];
      expect(gaps[0]).toBeGreaterThanOrEqual(90);
      expect(gaps[1]).toBeGreaterThanOrEqual(190);
      expect(await DeadLetterRecord.countDocuments({ jobId: String(job.id) })).toBe(0);
    } finally {
      await runtime.close();
    }
  });

  it('dead-letters a rejected request after one attempt, and an outage once its window is spent', async () => {
    let rejectedRuns = 0;
    let outageRuns = 0;
    const runtime = createWorkerRuntime({
      config: { REDIS_URL },
      pollIntervalMs: 0,
      retryPolicy,
      handlers: {
        'test.ml_rejected': async () => {
          rejectedRuns += 1;
          throw new DependencyError('ml', 'ML 422', { retryable: false });
        },
        'test.ml_down': async () => {
          outageRuns += 1;
          throw outage();
        },
      },
    });
    try {
      const orgId = new mongoose.Types.ObjectId().toString();
      const rejected = await runtime.workflowsQueue.add('test.ml_rejected', {
        orgId,
        idempotencyKey: `rejected-${Date.now()}`,
      });
      const down = await runtime.workflowsQueue.add('test.ml_down', {
        orgId,
        idempotencyKey: `down-${Date.now()}`,
      });
      await waitFor(
        async () =>
          (await DeadLetterRecord.countDocuments({
            jobId: { $in: [String(rejected.id), String(down.id)] },
          })) === 2
      );
      const rec = await DeadLetterRecord.findOne({ jobId: String(rejected.id) }).lean();
      expect(rec?.attemptsMade).toBe(1);
      expect(rejectedRuns).toBe(1);
      const downRec = await DeadLetterRecord.findOne({ jobId: String(down.id) }).lean();
      expect(downRec?.attemptsMade).toBe(4);
      expect(outageRuns).toBe(4);
    } finally {
      await runtime.close();
    }
  });
});

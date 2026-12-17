// Purpose: Prove two workers consuming one queue never process a job twice, including when the same work is enqueued twice.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { createQueues } from '../../src/queues/queues.js';
import { DeadLetterRecord, ProcessedJob } from '../../src/queues/models.js';
import { createWorkerRuntime } from '../../src/worker.js';
import { Warehouse } from '../../src/modules/warehouses/model.js';

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const JOBS = 30;

/** A handler whose side effect is a uniquely coded warehouse, so a double run is visible. */
const handlers = {
  'test.count': async (/** @type {any} */ job, /** @type {any} */ session) => {
    await new Promise((r) => setTimeout(r, 20 + Math.floor(Math.random() * 30)));
    await Warehouse.create(
      [
        {
          orgId: job.data.orgId,
          code: job.data.code,
          name: 'Counted once',
          location: { city: 'BLR', country: 'IN' },
          capacityUnits: 1,
        },
      ],
      { session }
    );
    return { code: job.data.code };
  },
};

describe('two workers on one queue', () => {
  it('process every job exactly once, even when each job is enqueued twice', async () => {
    const orgId = new mongoose.Types.ObjectId().toString();
    const config = { REDIS_URL };
    const options = { pollIntervalMs: 0, workerOptions: { concurrency: 5 } };
    const w1 = createWorkerRuntime({ config, handlers, ...options });
    const w2 = createWorkerRuntime({ config, handlers, ...options });
    const { workflowsQueue, close } = createQueues(REDIS_URL);
    const keys = Array.from({ length: JOBS }, (_, i) => `two-workers-${orgId}-${i}`);
    try {
      // Each unit of work is enqueued twice under different job ids; only the idempotency key matches.
      for (const [i, key] of keys.entries()) {
        const data = { orgId, idempotencyKey: key, code: `WH-TW-${i}` };
        await workflowsQueue.add('test.count', data, { jobId: `${key}-a` });
        await workflowsQueue.add('test.count', data, { jobId: `${key}-b` });
      }
      const deadline = Date.now() + 25000;
      let done = 0;
      while (Date.now() < deadline) {
        done = await ProcessedJob.countDocuments({ idempotencyKey: { $in: keys } });
        const counts = await workflowsQueue.getJobCounts('waiting', 'active', 'delayed');
        if (done === JOBS && counts.waiting + counts.active + counts.delayed === 0) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      expect(done).toBe(JOBS);
      expect(await Warehouse.countDocuments({ orgId })).toBe(JOBS);
      const perCode = await Warehouse.aggregate([
        { $match: { orgId: new mongoose.Types.ObjectId(orgId) } },
        { $group: { _id: '$code', n: { $sum: 1 } } },
        { $match: { n: { $gt: 1 } } },
      ]);
      expect(perCode).toEqual([]);
    } finally {
      await close();
      await w1.close();
      await w2.close();
    }
  }, 40000);

  it('poison jobs are dead-lettered after their retries without stopping healthy work', async () => {
    const orgId = new mongoose.Types.ObjectId().toString();
    const config = { REDIS_URL };
    const runtime = createWorkerRuntime({ config, handlers, pollIntervalMs: 0 });
    const { workflowsQueue, close } = createQueues(REDIS_URL);
    const retry = { attempts: 2, backoff: { type: 'fixed', delay: 50 } };
    try {
      const unknown = await workflowsQueue.add(
        'no.such.handler',
        { orgId, idempotencyKey: `poison-unknown-${orgId}` },
        retry
      );
      const malformed = await workflowsQueue.add(
        'test.count',
        { orgId, idempotencyKey: `poison-malformed-${orgId}` }, // no `code`: the write fails validation
        retry
      );
      await workflowsQueue.add('test.count', {
        orgId,
        idempotencyKey: `healthy-${orgId}`,
        code: 'WH-HEALTHY',
      });

      const deadline = Date.now() + 20000;
      let dead = 0;
      let healthy = 0;
      while (Date.now() < deadline && (dead < 2 || healthy < 1)) {
        dead = await DeadLetterRecord.countDocuments({
          jobId: { $in: [String(unknown.id), String(malformed.id)] },
        });
        healthy = await Warehouse.countDocuments({ orgId, code: 'WH-HEALTHY' });
        await new Promise((r) => setTimeout(r, 150));
      }
      expect(healthy).toBe(1);
      expect(dead).toBe(2);
      const unknownRecord = await DeadLetterRecord.findOne({ jobId: String(unknown.id) }).lean();
      expect(unknownRecord?.errorMessage).toBe(
        'No handler registered for job type: no.such.handler'
      );
      expect(unknownRecord?.attemptsMade).toBe(2);
    } finally {
      await close();
      await runtime.close();
    }
  }, 30000);
});

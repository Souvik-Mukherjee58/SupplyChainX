import { spawn } from 'node:child_process';
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { Queue } from 'bullmq';
import { createQueues, QUEUE_NAMES } from '../../src/queues/queues.js';
import { DeadLetterRecord, ProcessedJob } from '../../src/queues/models.js';
import { parseRedisUrl, createRedisClient, checkRedisReady } from '../../src/config/redis.js';
import { Warehouse } from '../../src/modules/warehouses/model.js';
import { createWorkerRuntime } from '../../src/worker.js';
import { createRedisRateLimiter } from '../../src/middleware/redisRateLimit.js';

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';

/** True once the BullMQ DLQ holds a job pointing back at `jobId`, whatever its state. */
async function hasDlqJobFor(dlqQueue, jobId) {
  const states = ['waiting', 'delayed', 'active', 'completed', 'failed'];
  const dlqJobs = await dlqQueue.getJobs(states);
  return dlqJobs.some((j) => j.data?.originalJobId === jobId);
}

describe('Real Redis + BullMQ Worker Integration (SIGKILL mid-job, DLQ & rate-limiter-flexible)', () => {
  it('verifies ioredis readiness and rate-limiter-flexible per-IP/per-user 429 with Retry-After', async () => {
    const client = await createRedisClient(REDIS_URL);
    await expect(checkRedisReady(client)).resolves.toBe('up');

    const limiter = createRedisRateLimiter({
      redisClient: client,
      prefix: `rl-test-${Date.now()}`,
      windowSeconds: 30,
      maxPerIp: 2,
      maxPerUser: 2,
    });

    const invoke = () =>
      new Promise((resolve) => {
        const headers = {};
        const req = { ip: '10.9.9.9', user: { userId: 'u-redis-1' } };
        const res = {
          setHeader: (k, v) => {
            headers[k] = v;
          },
        };
        limiter(req, res, (err) => resolve({ err: err || null, headers }));
      });

    const r1 = await invoke();
    const r2 = await invoke();
    const r3 = await invoke();
    expect(r1.err).toBeNull();
    expect(r2.err).toBeNull();
    expect(r3.err).toBeTruthy();
    expect(r3.err.statusCode).toBe(429);
    expect(Number(r3.headers['Retry-After'])).toBeGreaterThanOrEqual(1);

    await client.quit();
  });

  it('retries with backoff and sends exhausted jobs to BullMQ DLQ and DeadLetterRecord', async () => {
    const config = { REDIS_URL };
    const runtime = createWorkerRuntime({
      config,
      pollIntervalMs: 0,
      workerOptions: { lockDuration: 5000 },
    });

    const dlqQueue = new Queue(QUEUE_NAMES.DLQ, {
      connection: parseRedisUrl(REDIS_URL),
    });

    try {
      const orgId = new mongoose.Types.ObjectId().toString();
      const job = await runtime.workflowsQueue.add(
        'test.fail_always',
        {
          orgId,
          idempotencyKey: `dlq-real-${Date.now()}`,
        },
        {
          attempts: 2,
          backoff: { type: 'exponential', delay: 100 },
        }
      );

      // recordDeadLetter writes the Mongo record before it adds the BullMQ DLQ job,
      // so wait for both instead of reading the queue as soon as the record appears.
      const jobId = String(job.id);
      const deadline = Date.now() + 15000;
      let dlqRecord = null;
      let inDlqQueue = false;
      while (Date.now() < deadline) {
        dlqRecord ??= await DeadLetterRecord.findOne({ jobId }).lean();
        inDlqQueue = dlqRecord ? await hasDlqJobFor(dlqQueue, jobId) : false;
        if (inDlqQueue) break;
        await new Promise((r) => setTimeout(r, 150));
      }

      expect(dlqRecord).not.toBeNull();
      expect(dlqRecord.attemptsMade).toBe(2);
      expect(dlqRecord.errorMessage).toContain('Intentional terminal worker test failure');
      expect(inDlqQueue).toBe(true);
    } finally {
      // Always stop this worker: left running, it steals the next test's job.
      await dlqQueue.close();
      await runtime.close();
    }
  });

  it('kills worker process mid-job (SIGKILL) and guarantees side effect executes strictly once on restart', async () => {
    const orgId = new mongoose.Types.ObjectId().toString();
    const idempotencyKey = `sigkill-exact-once-${Date.now()}`;
    const mongoUri = process.env.MONGO_URI;

    const { workflowsQueue, close: closeProducer } = createQueues(REDIS_URL);
    await workflowsQueue.add(
      'test.slow_create_warehouse',
      { orgId, idempotencyKey, warehouseCode: 'WH-KILL-1' },
      { attempts: 3, backoff: { type: 'fixed', delay: 200 } }
    );
    await closeProducer();

    const worker1Script = `
      import { connectDb } from './src/config/db.js';
      import { createWorkerRuntime } from './src/worker.js';
      import { Warehouse } from './src/modules/warehouses/model.js';
      await connectDb(${JSON.stringify(mongoUri)});
      createWorkerRuntime({
        config: { REDIS_URL: ${JSON.stringify(REDIS_URL)} },
        pollIntervalMs: 0,
        workerOptions: { lockDuration: 1500, stalledInterval: 500 },
        handlers: {
          'test.slow_create_warehouse': async (job, session) => {
            await Warehouse.create([{
              orgId: job.data.orgId,
              code: job.data.warehouseCode,
              name: 'Killed Once',
              location: { city: 'BLR', country: 'IN' },
              capacityUnits: 100,
            }], { session });
            return { created: true };
          },
        },
        onAfterCommitHook: async () => {
          console.log('READY_FOR_SIGKILL');
          await new Promise((r) => setTimeout(r, 15000));
        },
      });
    `;

    const child1 = spawn('node', ['--input-type=module', '-e', worker1Script], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        child1.kill('SIGKILL');
        reject(new Error('Worker 1 did not reach SIGKILL hook'));
      }, 15000);
      child1.stdout.on('data', (chunk) => {
        if (chunk.toString().includes('READY_FOR_SIGKILL')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child1.stderr.on('data', () => {});
    });

    child1.kill('SIGKILL');
    await new Promise((r) => child1.once('exit', r));

    const runtime2 = createWorkerRuntime({
      config: { REDIS_URL },
      pollIntervalMs: 0,
      workerOptions: { lockDuration: 2000, stalledInterval: 400 },
      handlers: {
        'test.slow_create_warehouse': async (job, session) => {
          await Warehouse.create(
            [
              {
                orgId: job.data.orgId,
                code: job.data.warehouseCode,
                name: 'Should Not Run Twice',
                location: { city: 'BLR', country: 'IN' },
                capacityUnits: 100,
              },
            ],
            { session }
          );
          return { duplicateAttempt: true };
        },
      },
    });

    try {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const counts = await runtime2.workflowsQueue.getJobCounts(
          'completed',
          'waiting',
          'active',
          'delayed'
        );
        if (
          counts.waiting === 0 &&
          counts.active === 0 &&
          counts.delayed === 0 &&
          counts.completed >= 1
        ) {
          break;
        }
        await new Promise((r) => setTimeout(r, 200));
      }

      expect(await Warehouse.countDocuments({ orgId, code: 'WH-KILL-1' })).toBe(1);
      expect(await ProcessedJob.countDocuments({ idempotencyKey })).toBe(1);
    } finally {
      await runtime2.close();
    }
  });
});

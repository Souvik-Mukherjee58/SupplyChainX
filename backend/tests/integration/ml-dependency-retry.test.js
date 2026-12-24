// Purpose: F8. An ML outage (connection refused, timeout, 5xx) is a dependency outage: the job retries with exponential backoff for a bounded long window before it is dead-lettered. An ML rejection of the request (4xx, a validation error) fails fast. Errors of any other kind keep the previous policy (3 attempts).
import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { DeadLetterRecord } from '../../src/queues/models.js';
import { createQueues } from '../../src/queues/queues.js';
import {
  BACKOFF_TYPE,
  DEPENDENCY_RETRY,
  defaultRetryPolicy,
  dependencyRetryWindowMs,
} from '../../src/queues/retryPolicy.js';
import { handleWorkerFailure } from '../../src/queues/workerJobs.js';
import { callAnomalyMlService } from '../../src/workflows/anomalyFeatureHelpers.js';

const config = /** @type {any} */ ({
  ML_SERVICE_URL: 'http://ml.local',
  ML_INTERNAL_TOKEN: 'token',
  ML_TIMEOUT_MS: 50,
});
const features = /** @type {any} */ ({ quantityDelta: -3 });

/** @param {typeof fetch} fetchImpl */
const callMl = (fetchImpl) => callAnomalyMlService({ config, fetchImpl, features });

const refused = /** @type {typeof fetch} */ (
  async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  }
);
const hangs = /** @type {typeof fetch} */ (
  (_url, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    })
);
/** @param {number} status */
const answers = (status) =>
  /** @type {typeof fetch} */ (async () => new Response('{}', { status }));

describe('ML errors are classified for the retry policy (F8)', () => {
  it.each([
    ['connection refused', refused],
    ['timeout', hangs],
    ['HTTP 500', answers(500)],
    ['HTTP 503', answers(503)],
    ['HTTP 429', answers(429)],
  ])('%s is a retryable dependency outage', async (_label, fetchImpl) => {
    const err = await callMl(fetchImpl).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ retryable: true, dependency: 'ml' });
  });

  it.each([
    ['HTTP 400', 400],
    ['HTTP 422', 422],
  ])('%s (the request was rejected) fails fast', async (_label, status) => {
    const err = await callMl(answers(status)).catch((e) => e);
    expect(err).toMatchObject({ retryable: false, dependency: 'ml' });
  });
});

describe('retry policy', () => {
  const outage = Object.assign(new Error('ML down'), { retryable: true });
  const rejected = Object.assign(new Error('ML 422'), { retryable: false });
  const other = new Error('something else');

  it('dependency outages back off exponentially up to a cap, then stop', () => {
    const delays = Array.from({ length: DEPENDENCY_RETRY.maxAttempts }, (_, i) =>
      defaultRetryPolicy.delayMs(i + 1, outage)
    );
    expect(delays.slice(0, 4)).toEqual([1000, 2000, 4000, 8000]);
    expect(Math.max(...delays)).toBe(DEPENDENCY_RETRY.maxDelayMs);
    // The last attempt is not retried.
    expect(delays.at(-1)).toBe(-1);
  });

  it('the dependency window is bounded and long (about half an hour)', () => {
    const windowMs = dependencyRetryWindowMs();
    expect(windowMs).toBeGreaterThanOrEqual(25 * 60_000);
    expect(windowMs).toBeLessThanOrEqual(40 * 60_000);
  });

  it('a rejected request is not retried', () => {
    expect(defaultRetryPolicy.delayMs(1, rejected)).toBe(-1);
  });

  it('any other error keeps the previous policy: 3 attempts, 500 ms exponential', () => {
    expect([1, 2, 3].map((n) => defaultRetryPolicy.delayMs(n, other))).toEqual([500, 1000, -1]);
  });

  it('the workflow queue uses the policy by default', async () => {
    const { workflowsQueue, close } = createQueues('redis://127.0.0.1:1', {});
    try {
      expect(workflowsQueue.defaultJobOptions).toMatchObject({
        attempts: defaultRetryPolicy.maxAttempts,
        backoff: { type: BACKOFF_TYPE },
      });
    } finally {
      await close();
    }
  });
});

describe('dead-lettering follows the policy', () => {
  /** @param {number} attemptsMade */
  const job = (attemptsMade) =>
    /** @type {any} */ ({
      id: `job-${Math.random().toString(36).slice(2)}`,
      name: 'inventory.anomaly_check',
      attemptsMade,
      opts: { attempts: defaultRetryPolicy.maxAttempts, backoff: { type: BACKOFF_TYPE } },
      data: { orgId: String(new mongoose.Types.ObjectId()), idempotencyKey: `k-${Math.random()}` },
    });
  const dlq = () => ({ add: vi.fn(async () => ({})) });
  const outage = Object.assign(new Error('ML down'), { retryable: true });

  it('an ML outage is not dead-lettered while its window lasts', async () => {
    const j = job(3);
    await handleWorkerFailure({ job: j, err: outage, logger: null, dlqQueue: dlq() });
    expect(await DeadLetterRecord.countDocuments({ jobId: j.id })).toBe(0);
  });

  it('an ML outage is dead-lettered when the window is spent', async () => {
    const j = job(DEPENDENCY_RETRY.maxAttempts);
    await handleWorkerFailure({ job: j, err: outage, logger: null, dlqQueue: dlq() });
    expect(await DeadLetterRecord.countDocuments({ jobId: j.id })).toBe(1);
  });

  it('a rejected request is dead-lettered after its first attempt', async () => {
    const j = job(1);
    const rejected = Object.assign(new Error('ML 422'), { retryable: false });
    await handleWorkerFailure({ job: j, err: rejected, logger: null, dlqQueue: dlq() });
    expect(await DeadLetterRecord.countDocuments({ jobId: j.id })).toBe(1);
  });

  it('any other error is dead-lettered after 3 attempts, as before', async () => {
    const early = job(2);
    await handleWorkerFailure({ job: early, err: new Error('x'), logger: null, dlqQueue: dlq() });
    expect(await DeadLetterRecord.countDocuments({ jobId: early.id })).toBe(0);
    const spent = job(3);
    await handleWorkerFailure({ job: spent, err: new Error('x'), logger: null, dlqQueue: dlq() });
    expect(await DeadLetterRecord.countDocuments({ jobId: spent.id })).toBe(1);
  });
});

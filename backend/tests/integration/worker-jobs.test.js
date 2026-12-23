// Purpose: The worker's job logic without Redis: unknown jobs fail, jobs run exactly once and complete their outbox row, spent retries are dead-lettered, and the outbox poller survives errors.
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeadLetterRecord, OutboxEvent, ProcessedJob } from '../../src/queues/models.js';
import { QUEUE_NAMES } from '../../src/queues/queues.js';
import { queueRepository } from '../../src/queues/repository.js';
import {
  handleWorkerFailure,
  processWorkerJob,
  startOutboxPoller,
} from '../../src/queues/workerJobs.js';

const ORG = new mongoose.Types.ObjectId();

/** @param {Record<string, unknown>} over */
function fakeJob(over = {}) {
  return /** @type {any} */ ({
    id: `job-${Math.random().toString(36).slice(2)}`,
    name: 'test.echo',
    attemptsMade: 1,
    opts: { attempts: 3 },
    data: { orgId: String(ORG), idempotencyKey: `key-${Math.random()}`, payload: { n: 1 } },
    ...over,
  });
}

const logger = () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('processWorkerJob', () => {
  it('refuses a job type with no handler', async () => {
    await expect(
      processWorkerJob({ job: fakeJob({ name: 'no.such' }), registry: {} })
    ).rejects.toThrow('No handler registered for job type: no.such');
  });

  it('runs a job once, completes its outbox row, and deduplicates a redelivery', async () => {
    const [outbox] = await OutboxEvent.create([
      {
        orgId: ORG,
        eventType: 'test.echo',
        eventKey: `wj-${Date.now()}`,
        payload: {},
        status: 'DISPATCHED',
      },
    ]);
    const handler = vi.fn(async () => ({ handled: true }));
    const job = fakeJob({
      data: {
        orgId: String(ORG),
        idempotencyKey: `once-${Date.now()}`,
        outboxEventId: String(outbox?._id),
      },
    });
    const first = await processWorkerJob({ job, registry: { 'test.echo': handler } });
    const again = await processWorkerJob({ job, registry: { 'test.echo': handler } });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(first).toMatchObject({ deduplicated: false, result: { handled: true } });
    expect(again).toMatchObject({ deduplicated: true, result: { handled: true } });
    expect(await ProcessedJob.countDocuments({ idempotencyKey: job.data.idempotencyKey })).toBe(1);
    expect((await OutboxEvent.findById(outbox?._id).lean())?.status).toBe('COMPLETED');
  });

  it('a failing handler leaves no processed record, so a retry runs it again', async () => {
    const job = fakeJob();
    const failing = vi.fn(async () => {
      throw new Error('boom');
    });
    await expect(processWorkerJob({ job, registry: { 'test.echo': failing } })).rejects.toThrow(
      'boom'
    );
    expect(await ProcessedJob.countDocuments({ idempotencyKey: job.data.idempotencyKey })).toBe(0);
  });
});

describe('handleWorkerFailure', () => {
  it('ignores a failure without a job', async () => {
    const log = logger();
    await handleWorkerFailure({
      job: undefined,
      err: new Error('x'),
      logger: log,
      dlqQueue: /** @type {any} */ ({ add: vi.fn() }),
    });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('logs but does not dead-letter while retries remain', async () => {
    const log = logger();
    const dlq = { add: vi.fn() };
    const job = fakeJob({ attemptsMade: 2, opts: { attempts: 3 } });
    await handleWorkerFailure({ job, err: new Error('transient'), logger: log, dlqQueue: dlq });
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: job.id, attemptsMade: 2, maxAttempts: 3, err: 'transient' }),
      'Worker job failed'
    );
    expect(dlq.add).not.toHaveBeenCalled();
    expect(await DeadLetterRecord.countDocuments({ jobId: job.id })).toBe(0);
  });

  it('dead-letters a job whose retries are spent and parks its outbox row', async () => {
    const [outbox] = await OutboxEvent.create([
      {
        orgId: ORG,
        eventType: 'test.echo',
        eventKey: `dl-${Date.now()}`,
        payload: {},
        status: 'DISPATCHED',
      },
    ]);
    const dlq = { add: vi.fn(async () => ({})) };
    const job = fakeJob({
      attemptsMade: 3,
      opts: { attempts: 3 },
      data: {
        orgId: String(ORG),
        idempotencyKey: `spent-${Date.now()}`,
        outboxEventId: String(outbox?._id),
      },
    });
    await handleWorkerFailure({ job, err: new Error('poison'), logger: logger(), dlqQueue: dlq });

    const record = await DeadLetterRecord.findOne({ jobId: job.id }).lean();
    expect(record).toMatchObject({ errorMessage: 'poison', attemptsMade: 3, jobName: 'test.echo' });
    expect((await OutboxEvent.findById(outbox?._id).lean())?.status).toBe('DEAD_LETTER');
    expect(dlq.add).toHaveBeenCalledWith(
      'dlq:test.echo',
      expect.objectContaining({ idempotencyKey: job.data.idempotencyKey, errorMessage: 'poison' }),
      { jobId: `dlq-${QUEUE_NAMES.WORKFLOWS}-${job.id}` }
    );
  });

  it('a job with no attempts option is dead-lettered after its first failure', async () => {
    const dlq = { add: vi.fn(async () => ({})) };
    const job = fakeJob({ attemptsMade: 1, opts: {} });
    await handleWorkerFailure({ job, err: new Error('once'), logger: null, dlqQueue: dlq });
    expect(await DeadLetterRecord.countDocuments({ jobId: job.id })).toBe(1);
  });
});

describe('startOutboxPoller', () => {
  it('is off when the interval is zero', () => {
    expect(startOutboxPoller({ workflowsQueue: /** @type {any} */ ({}), pollIntervalMs: 0 })).toBe(
      null
    );
  });

  it('dispatches pending events on its interval and logs, not throws, when a poll fails', async () => {
    await OutboxEvent.create([
      { orgId: ORG, eventType: 'test.echo', eventKey: `poll-${Date.now()}`, payload: {} },
    ]);
    const added = [];
    const queue = { add: vi.fn(async (/** @type {string} */ name) => added.push(name)) };
    const log = logger();
    vi.spyOn(queueRepository, 'findDispatchableOutbox').mockRejectedValueOnce(new Error('db down'));
    const timer = startOutboxPoller({ workflowsQueue: queue, logger: log, pollIntervalMs: 20 });
    try {
      const deadline = Date.now() + 3000;
      while (added.length === 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20));
      }
    } finally {
      if (timer) clearInterval(timer);
    }
    expect(log.error).toHaveBeenCalledWith({ err: 'db down' }, 'Outbox poll error');
    expect(added).toEqual(['test.echo']);
  });
});

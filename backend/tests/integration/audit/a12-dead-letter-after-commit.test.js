// Purpose: H5 / audit A12. A job whose work committed but whose after-commit publish kept failing is dead-lettered without undoing that: its outbox event stays COMPLETED (the aggregate moves on), the dead-letter record says only the publish failed, and replaying it publishes once and never runs the work again.
import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../../src/config/env.js';
import { createDlqService } from '../../../src/modules/dlq/service.js';
import { DeadLetterRecord, OutboxEvent, ProcessedJob } from '../../../src/queues/models.js';
import { queueRepository } from '../../../src/queues/repository.js';
import { handleWorkerFailure, processWorkerJob } from '../../../src/queues/workerJobs.js';
import { DEPENDENCY_RETRY } from '../../../src/queues/retryPolicy.js';

const ORG = new mongoose.Types.ObjectId();
const AGGREGATE = `inventory:${ORG}:p1:w1:low_stock`;

/** @param {string} eventKey @param {string} status */
const outbox = async (eventKey, status) =>
  (
    await OutboxEvent.create([
      {
        orgId: ORG,
        eventType: 'test.publish',
        eventKey,
        aggregateKey: AGGREGATE,
        status,
        payload: {},
      },
    ])
  )[0];

describe('dead-lettering after the work committed (A12)', () => {
  it('keeps the committed state, releases the aggregate, and records a publish to replay', async () => {
    const first = await outbox(`e1-${Date.now()}`, 'DISPATCHED');
    const next = await outbox(`e2-${Date.now()}`, 'PENDING');
    let runs = 0;
    const notification = {
      _id: String(new mongoose.Types.ObjectId()),
      orgId: String(ORG),
      title: 'x',
    };
    const registry = {
      'test.publish': {
        run: async () => {
          runs += 1;
          return { notification };
        },
        afterCommit: async () => {
          throw new Error('redis publish failed');
        },
      },
    };
    const job = /** @type {any} */ ({
      id: `job-${first._id}`,
      name: 'test.publish',
      attemptsMade: DEPENDENCY_RETRY.maxAttempts,
      opts: { attempts: 1 },
      data: {
        orgId: String(ORG),
        idempotencyKey: `ik-${first._id}`,
        outboxEventId: String(first._id),
      },
    });

    const err = await processWorkerJob({ job, registry }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    await handleWorkerFailure({
      job,
      err,
      logger: null,
      dlqQueue: { add: vi.fn(async () => ({})) },
    });

    expect((await OutboxEvent.findById(first._id).lean())?.status).toBe('COMPLETED');
    const record = await DeadLetterRecord.findOne({ jobId: job.id }).lean();
    expect(record).toMatchObject({ failedStep: 'post_commit', status: 'PENDING' });
    expect(
      (await ProcessedJob.findOne({ idempotencyKey: job.data.idempotencyKey }).lean())?.postCommit
    ).toBe('PENDING');
    // The aggregate is not parked: its next event is dispatchable.
    const dispatchable = await queueRepository.findDispatchableOutbox(50);
    expect(dispatchable.map((e) => String(e._id))).toContain(String(next._id));
    expect(runs).toBe(1);

    // Replay publishes the stored notification once, without running the work again.
    const publish = vi.fn(async () => 1);
    const dlq = createDlqService(loadConfig(process.env), {
      redisPublisher: /** @type {any} */ ({ status: 'ready', publish }),
    });
    const replayed = await dlq.replay({
      orgId: String(ORG),
      id: String(record?._id),
      actorUserId: String(new mongoose.Types.ObjectId()),
      actorRole: 'org_admin',
    });
    expect(replayed.outcome).toMatchObject({ replayedStep: 'post_commit', published: true });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(JSON.parse(publish.mock.calls[0][1]).payload).toMatchObject({ _id: notification._id });
    expect(runs).toBe(1);
    expect(
      (await ProcessedJob.findOne({ idempotencyKey: job.data.idempotencyKey }).lean())?.postCommit
    ).toBe('DONE');
    expect((await DeadLetterRecord.findById(record?._id).lean())?.status).toBe('REPLAYED');
  });

  it('replaying a publish while the real-time channel is down is a 503 and leaves the record to retry', async () => {
    const event = await outbox(`e3-${Date.now()}`, 'COMPLETED');
    const key = `ik-${event._id}`;
    await ProcessedJob.create({
      orgId: ORG,
      queueName: 'workflows',
      jobId: 'j3',
      idempotencyKey: key,
      result: { notification: { orgId: String(ORG), _id: 'n3' } },
      postCommit: 'PENDING',
    });
    const record = await DeadLetterRecord.create({
      orgId: ORG,
      queueName: 'workflows',
      jobName: 'test.publish',
      jobId: 'j3',
      idempotencyKey: key,
      payload: { outboxEventId: String(event._id) },
      attemptsMade: 3,
      errorMessage: 'publish failed',
      failedStep: 'post_commit',
    });
    const dlq = createDlqService(loadConfig(process.env), {
      redisPublisher: /** @type {any} */ ({ status: 'end', publish: vi.fn() }),
    });
    const err = await dlq
      .replay({
        orgId: String(ORG),
        id: String(record._id),
        actorUserId: String(new mongoose.Types.ObjectId()),
        actorRole: 'org_admin',
      })
      .catch((e) => e);
    expect(err).toMatchObject({ statusCode: 503 });
    expect((await DeadLetterRecord.findById(record._id).lean())?.status).toBe('PENDING');
  });

  it('marking an outbox event dead-lettered never overwrites a completed one', async () => {
    const done = await outbox(`e4-${Date.now()}`, 'COMPLETED');
    await queueRepository.markOutboxDeadLetter({ id: done._id, errorMessage: 'late' });
    expect((await OutboxEvent.findById(done._id).lean())?.status).toBe('COMPLETED');
  });
});

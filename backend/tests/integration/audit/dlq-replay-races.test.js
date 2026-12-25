// Purpose: J3 / review R8 and R9. A publish-only dead-letter replay is claimed atomically, so two concurrent replays publish once (the other gets 409), and nothing is published again when the original publish had already succeeded.
import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../../src/config/env.js';
import { createDlqService } from '../../../src/modules/dlq/service.js';
import { recordDeadLetter } from '../../../src/queues/processor.js';
import { DeadLetterRecord, OutboxEvent, ProcessedJob } from '../../../src/queues/models.js';

const ORG = new mongoose.Types.ObjectId();
const actor = () => ({
  actorUserId: String(new mongoose.Types.ObjectId()),
  actorRole: /** @type {const} */ ('org_admin'),
});

/** A committed job whose publish state is `postCommit`, dead-lettered as `failedStep`. */
async function deadLettered(
  /** @type {'PENDING' | 'DONE'} */ postCommit,
  /** @type {'post_commit' | 'none'} */ failedStep
) {
  const key = `k-${new mongoose.Types.ObjectId()}`;
  await ProcessedJob.create({
    orgId: ORG,
    queueName: 'workflows',
    jobId: key,
    idempotencyKey: key,
    result: { notification: { orgId: String(ORG), _id: `n-${key}` } },
    postCommit,
  });
  return DeadLetterRecord.create({
    orgId: ORG,
    queueName: 'workflows',
    jobName: 'test.publish',
    jobId: key,
    idempotencyKey: key,
    payload: {},
    attemptsMade: 3,
    errorMessage: 'x',
    failedStep,
  });
}

const service = (/** @type {ReturnType<typeof vi.fn>} */ publish) =>
  createDlqService(loadConfig(process.env), {
    redisPublisher: /** @type {any} */ ({ status: 'ready', publish }),
  });

describe('publish-only replay (R8, R9)', () => {
  it('two concurrent replays publish once; the second is a 409', async () => {
    const record = await deadLettered('PENDING', 'post_commit');
    const publish = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 50));
      return 1;
    });
    const dlq = service(publish);
    const outcomes = await Promise.allSettled([
      dlq.replay({ orgId: String(ORG), id: String(record._id), ...actor() }),
      dlq.replay({ orgId: String(ORG), id: String(record._id), ...actor() }),
    ]);
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find((o) => o.status === 'rejected');
    expect(rejected && 'reason' in rejected ? rejected.reason : null).toMatchObject({
      statusCode: 409,
      code: 'ALREADY_REPLAYED',
    });
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('a failed publish returns the record to PENDING so it can be replayed again', async () => {
    const record = await deadLettered('PENDING', 'post_commit');
    const down = createDlqService(loadConfig(process.env), {
      redisPublisher: /** @type {any} */ ({ status: 'end', publish: vi.fn() }),
    });
    await expect(
      down.replay({ orgId: String(ORG), id: String(record._id), ...actor() })
    ).rejects.toMatchObject({ statusCode: 503 });
    expect((await DeadLetterRecord.findById(record._id).lean())?.status).toBe('PENDING');
  });

  it('nothing is published again when the original publish had succeeded', async () => {
    const record = await deadLettered('DONE', 'post_commit');
    const publish = vi.fn(async () => 1);
    const out = await service(publish).replay({
      orgId: String(ORG),
      id: String(record._id),
      ...actor(),
    });
    expect(publish).not.toHaveBeenCalled();
    expect(out.outcome).toMatchObject({ published: false });
    expect((await DeadLetterRecord.findById(record._id).lean())?.status).toBe('REPLAYED');
  });

  it('a job that failed after its publish succeeded is dead-lettered with nothing to replay', async () => {
    const key = `k-${new mongoose.Types.ObjectId()}`;
    const [event] = await OutboxEvent.create([
      {
        orgId: ORG,
        eventType: 'test.publish',
        eventKey: key,
        aggregateKey: `a:${key}`,
        status: 'DISPATCHED',
        payload: {},
      },
    ]);
    await ProcessedJob.create({
      orgId: ORG,
      queueName: 'workflows',
      jobId: key,
      idempotencyKey: key,
      result: {},
      postCommit: 'DONE',
    });
    await recordDeadLetter({
      orgId: ORG,
      queueName: 'workflows',
      jobName: 'test.publish',
      jobId: key,
      idempotencyKey: key,
      payload: {},
      attemptsMade: 3,
      errorMessage: 'completing the outbox row failed',
      outboxEventId: event?._id,
    });
    const record = await DeadLetterRecord.findOne({ idempotencyKey: key }).lean();
    expect(record?.failedStep).toBe('none');
    expect((await OutboxEvent.findById(event?._id).lean())?.status).toBe('COMPLETED');
  });
});

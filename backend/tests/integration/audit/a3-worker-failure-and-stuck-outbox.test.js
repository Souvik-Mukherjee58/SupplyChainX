// Purpose: Audit A3. A failure while dead-lettering a job is logged, never left as an unhandled rejection that crashes the worker; an outbox event stuck as DISPATCHED with no live job (crash, lost job) is returned to PENDING so its aggregate moves again; and a redelivered job deduplicated by the ledger still completes its outbox row.
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OutboxEvent } from '../../../src/queues/models.js';
import { reclaimStuckDispatched } from '../../../src/queues/outboxDispatcher.js';
import { queueRepository } from '../../../src/queues/repository.js';
import { onWorkerFailed, processWorkerJob } from '../../../src/queues/workerJobs.js';

const ORG = new mongoose.Types.ObjectId();
const logger = () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() });

afterEach(() => {
  vi.restoreAllMocks();
});

/** @param {string} eventKey @param {number} dispatchedAgoMs */
async function dispatched(eventKey, dispatchedAgoMs) {
  const [doc] = await OutboxEvent.create([
    {
      orgId: ORG,
      eventType: 'test.echo',
      eventKey,
      aggregateKey: `inventory:${ORG}:${eventKey}:w1:low_stock`,
      status: 'DISPATCHED',
      dispatchedAt: new Date(Date.now() - dispatchedAgoMs),
      payload: {},
    },
  ]);
  return doc;
}

/** A queue double: job states by job id. @param {Record<string, string>} states */
function queueWith(states) {
  const removed = /** @type {string[]} */ ([]);
  return {
    removed,
    async getJob(/** @type {string} */ id) {
      if (!(id in states)) return null;
      return {
        id,
        getState: async () => states[id],
        remove: async () => void removed.push(id),
      };
    },
  };
}

const jobIdOf = (/** @type {string} */ eventKey) => `${ORG}_${eventKey}`;
const statusOf = async (/** @type {string} */ eventKey) =>
  (await OutboxEvent.findOne({ eventKey }).lean())?.status;

describe('worker failure handling (A3)', () => {
  it('a failure while dead-lettering is logged, not left as an unhandled rejection', async () => {
    vi.spyOn(queueRepository, 'createDeadLetterRecord').mockRejectedValue(new Error('db down'));
    const log = logger();
    const job = /** @type {any} */ ({
      id: 'j1',
      name: 'test.echo',
      attemptsMade: 1,
      opts: {},
      data: { orgId: String(ORG), idempotencyKey: `k-${Date.now()}` },
    });
    await expect(
      onWorkerFailed({ job, err: new Error('boom'), logger: log, dlqQueue: { add: vi.fn() } })
    ).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: 'j1', err: 'db down' }),
      expect.stringMatching(/dead-letter/i)
    );
  });
});

describe('stuck DISPATCHED outbox events (A3)', () => {
  it('returns stale events with no live job to PENDING and leaves live or recent ones', async () => {
    const STALE = 20 * 60 * 1000;
    await dispatched('missing', STALE);
    await dispatched('failed', STALE);
    await dispatched('active', STALE);
    await dispatched('delayed', STALE);
    await dispatched('recent', 1000);
    const queue = queueWith({
      [jobIdOf('failed')]: 'failed',
      [jobIdOf('active')]: 'active',
      [jobIdOf('delayed')]: 'delayed',
    });

    const reclaimed = await reclaimStuckDispatched({ queue, staleMs: 10 * 60 * 1000 });

    expect(reclaimed).toBe(2);
    expect(await statusOf('missing')).toBe('PENDING');
    expect(await statusOf('failed')).toBe('PENDING');
    expect(queue.removed).toEqual([jobIdOf('failed')]);
    expect(await statusOf('active')).toBe('DISPATCHED');
    expect(await statusOf('delayed')).toBe('DISPATCHED');
    expect(await statusOf('recent')).toBe('DISPATCHED');
  });

  it('a redelivered job that the ledger deduplicates still completes its outbox row', async () => {
    const outbox = await dispatched(`dedup-${Date.now()}`, 0);
    const job = /** @type {any} */ ({
      id: 'j-dedup',
      name: 'test.echo',
      attemptsMade: 0,
      opts: {},
      data: {
        orgId: String(ORG),
        idempotencyKey: `dedup-key-${Date.now()}`,
        outboxEventId: String(outbox?._id),
      },
    });
    const registry = { 'test.echo': async () => ({ ok: true }) };
    await processWorkerJob({ job, registry });
    expect((await OutboxEvent.findById(outbox?._id).lean())?.status).toBe('COMPLETED');
    // The event was reclaimed and dispatched again after its work had committed.
    await OutboxEvent.updateOne({ _id: outbox?._id }, { $set: { status: 'DISPATCHED' } });
    const again = await processWorkerJob({ job, registry });
    expect(again.deduplicated).toBe(true);
    expect((await OutboxEvent.findById(outbox?._id).lean())?.status).toBe('COMPLETED');
  });
});

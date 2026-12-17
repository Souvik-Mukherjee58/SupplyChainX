import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { DeadLetterRecord, OutboxEvent, ProcessedJob } from '../src/queues/models.js';
import { executeIdempotently, recordDeadLetter } from '../src/queues/processor.js';
import { dispatchOutboxEvents } from '../src/queues/outboxDispatcher.js';
import { Warehouse } from '../src/modules/warehouses/model.js';

describe('Worker & Queue Idempotency, Crash Safety, Outbox & DLQ (2.1)', () => {
  it('executes handler once and records ProcessedJob on first run, then deduplicates replay', async () => {
    const orgId = new mongoose.Types.ObjectId();
    let executions = 0;

    const first = await executeIdempotently({
      orgId,
      queueName: 'supplychainx-workflows',
      jobId: 'job-1',
      idempotencyKey: 'evt-first-1',
      handler: async (session) => {
        executions += 1;
        await Warehouse.create(
          [
            {
              orgId,
              code: 'WH-IDEM-1',
              name: 'Idem Hub',
              location: { city: 'Pune', country: 'IN' },
              capacityUnits: 100,
            },
          ],
          { session }
        );
        return { createdCode: 'WH-IDEM-1' };
      },
    });

    expect(first.deduplicated).toBe(false);
    expect(first.result).toEqual({ createdCode: 'WH-IDEM-1' });
    expect(executions).toBe(1);

    const replay = await executeIdempotently({
      orgId,
      queueName: 'supplychainx-workflows',
      jobId: 'job-1-retry',
      idempotencyKey: 'evt-first-1',
      handler: async () => {
        executions += 1;
        return { shouldNeverRun: true };
      },
    });

    expect(replay.deduplicated).toBe(true);
    expect(replay.result).toEqual({ createdCode: 'WH-IDEM-1' });
    expect(executions).toBe(1);
    expect(await Warehouse.countDocuments({ orgId, code: 'WH-IDEM-1' })).toBe(1);
    expect(await ProcessedJob.countDocuments({ idempotencyKey: 'evt-first-1' })).toBe(1);
  });

  it('rolls back cleanly on mid-transaction crash before commit so retry produces exactly-once effect', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const idempotencyKey = `crash-before-commit-${Date.now()}`;

    await expect(
      executeIdempotently({
        orgId,
        queueName: 'supplychainx-workflows',
        jobId: 'job-crash-1',
        idempotencyKey,
        handler: async (session) => {
          await Warehouse.create(
            [
              {
                orgId,
                code: 'WH-CRASH-1',
                name: 'Rolled Back',
                location: { city: 'Delhi', country: 'IN' },
                capacityUnits: 100,
              },
            ],
            { session }
          );
          return { created: true };
        },
        onBeforeCommitHook: async () => {
          throw new Error('Simulated SIGKILL mid-transaction');
        },
      })
    ).rejects.toThrow('Simulated SIGKILL mid-transaction');

    // Nothing persisted when killed before commit
    expect(await Warehouse.countDocuments({ orgId, code: 'WH-CRASH-1' })).toBe(0);
    expect(await ProcessedJob.countDocuments({ idempotencyKey })).toBe(0);

    // Retry executes cleanly and produces exact-once side effect
    const recovered = await executeIdempotently({
      orgId,
      queueName: 'supplychainx-workflows',
      jobId: 'job-crash-1',
      idempotencyKey,
      handler: async (session) => {
        await Warehouse.create(
          [
            {
              orgId,
              code: 'WH-CRASH-1',
              name: 'Committed Once',
              location: { city: 'Delhi', country: 'IN' },
              capacityUnits: 100,
            },
          ],
          { session }
        );
        return { created: true };
      },
    });

    expect(recovered.deduplicated).toBe(false);
    expect(await Warehouse.countDocuments({ orgId, code: 'WH-CRASH-1' })).toBe(1);
  });

  it('deduplicates when worker dies after DB commit but before queue acknowledgment', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const idempotencyKey = `crash-after-commit-${Date.now()}`;
    let handlerRuns = 0;

    await expect(
      executeIdempotently({
        orgId,
        queueName: 'supplychainx-workflows',
        jobId: 'job-crash-2',
        idempotencyKey,
        handler: async (session) => {
          handlerRuns += 1;
          await Warehouse.create(
            [
              {
                orgId,
                code: 'WH-POST-KILL',
                name: 'Committed Pre-Ack',
                location: { city: 'Mumbai', country: 'IN' },
                capacityUnits: 100,
              },
            ],
            { session }
          );
          return { ok: true };
        },
        onAfterCommitHook: async () => {
          throw new Error('Simulated SIGKILL before BullMQ ack');
        },
      })
    ).rejects.toThrow('Simulated SIGKILL before BullMQ ack');

    const replay = await executeIdempotently({
      orgId,
      queueName: 'supplychainx-workflows',
      jobId: 'job-crash-2',
      idempotencyKey,
      handler: async () => {
        handlerRuns += 1;
        return { duplicate: true };
      },
    });

    expect(replay.deduplicated).toBe(true);
    expect(handlerRuns).toBe(1);
    expect(await Warehouse.countDocuments({ orgId, code: 'WH-POST-KILL' })).toBe(1);
  });

  it('dispatches PENDING outbox events with deterministic jobIds and tracks dispatch errors', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const okEvent = await OutboxEvent.create({
      orgId,
      eventType: 'inventory.low_stock',
      eventKey: 'low_stock:sku1:wh1',
      payload: { sku: 'SKU-1' },
    });
    const badEvent = await OutboxEvent.create({
      orgId,
      eventType: 'inventory.fail_dispatch',
      eventKey: 'fail:key:2',
      payload: { sku: 'SKU-2' },
    });

    const addMock = vi
      .fn()
      .mockResolvedValueOnce({ id: 'dispatched-1' })
      .mockRejectedValueOnce(new Error('Redis ECONNREFUSED'));

    const count = await dispatchOutboxEvents({ queue: { add: addMock } });
    expect(count).toBe(1);
    expect(addMock).toHaveBeenCalledTimes(2);

    const refreshedOk = await OutboxEvent.findById(okEvent._id).lean();
    expect(refreshedOk.status).toBe('DISPATCHED');
    expect(refreshedOk.dispatchedAt).toBeTruthy();

    const refreshedBad = await OutboxEvent.findById(badEvent._id).lean();
    expect(refreshedBad.status).toBe('PENDING');
    expect(refreshedBad.attempts).toBe(1);
    expect(refreshedBad.lastError).toBe('Redis ECONNREFUSED');
  });

  it('records DeadLetterRecord, marks outbox DEAD_LETTER, and enqueues onto DLQ', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const evt = await OutboxEvent.create({
      orgId,
      eventType: 'inventory.low_stock',
      eventKey: 'dlq:evt:1',
      payload: { sku: 'SKU-DLQ' },
      status: 'DISPATCHED',
    });

    const dlqAdd = vi.fn().mockResolvedValue({ id: 'dlq-job-1' });
    const dlqRecord = await recordDeadLetter({
      orgId,
      queueName: 'supplychainx-workflows',
      jobName: 'inventory.low_stock',
      jobId: 'job-dlq-1',
      idempotencyKey: 'dlq:evt:1',
      payload: { outboxEventId: evt._id.toString() },
      attemptsMade: 3,
      errorMessage: 'Downstream ML unavailable after 3 retries',
      dlqQueue: { add: dlqAdd },
      outboxEventId: evt._id,
    });

    expect(dlqRecord._id).toBeTruthy();
    expect(dlqAdd).toHaveBeenCalledTimes(1);

    const saved = await DeadLetterRecord.findById(dlqRecord._id).lean();
    expect(saved.attemptsMade).toBe(3);

    const updatedEvt = await OutboxEvent.findById(evt._id).lean();
    expect(updatedEvt.status).toBe('DEAD_LETTER');
    expect(updatedEvt.lastError).toContain('Downstream ML unavailable');
  });
});

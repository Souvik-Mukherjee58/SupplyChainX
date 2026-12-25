// Purpose: overnight-5 L4/G8. The BullMQ dead-letter queue mirrors the durable DeadLetterRecord rows and is never consumed, so each new dead letter trims mirror jobs older than 30 days: Redis keeps a bounded window, MongoDB keeps the record. L6/R5: the trim is best effort: if it fails, the dead letter still counts as recorded and the failure is logged as a warning.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { DeadLetterRecord } from '../../../src/queues/models.js';
import { DLQ_MIRROR_RETENTION_MS, recordDeadLetter } from '../../../src/queues/deadLetter.js';

describe('dead-letter queue mirror retention (G8)', () => {
  it('trims waiting mirror jobs older than 30 days after adding one', async () => {
    const add = vi.fn(async () => ({}));
    const clean = vi.fn(async () => []);
    await recordDeadLetter({
      orgId: new mongoose.Types.ObjectId(),
      queueName: 'supplychainx-workflows',
      jobName: 'test.echo',
      jobId: 'g8-1',
      idempotencyKey: `g8-${crypto.randomUUID()}`,
      payload: {},
      attemptsMade: 3,
      errorMessage: 'boom',
      dlqQueue: { add, clean },
    });
    expect(add).toHaveBeenCalledTimes(1);
    expect(DLQ_MIRROR_RETENTION_MS).toBe(30 * 86400 * 1000);
    expect(clean).toHaveBeenCalledWith(DLQ_MIRROR_RETENTION_MS, 1000, 'wait');
  });
  it('R5: a failed trim does not fail the dead-lettering', async () => {
    const warn = vi.fn();
    const idempotencyKey = `g8-${crypto.randomUUID()}`;
    const record = await recordDeadLetter({
      orgId: new mongoose.Types.ObjectId(),
      queueName: 'supplychainx-workflows',
      jobName: 'test.echo',
      jobId: 'g8-2',
      idempotencyKey,
      payload: {},
      attemptsMade: 3,
      errorMessage: 'boom',
      dlqQueue: {
        add: vi.fn(async () => ({})),
        clean: vi.fn(async () => {
          throw new Error('redis busy');
        }),
      },
      logger: /** @type {any} */ ({ warn }),
    });
    expect(record.idempotencyKey).toBe(idempotencyKey);
    expect(await DeadLetterRecord.countDocuments({ idempotencyKey })).toBe(1);
    expect(warn).toHaveBeenCalledWith(
      { err: 'redis busy', queueName: 'supplychainx-workflows' },
      'Trimming the dead-letter mirror failed; the dead letter is recorded'
    );
  });
});

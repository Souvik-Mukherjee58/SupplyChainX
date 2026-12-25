// Purpose: overnight-5 L4/G8. The BullMQ dead-letter queue mirrors the durable DeadLetterRecord rows and is never consumed, so each new dead letter trims mirror jobs older than 30 days: Redis keeps a bounded window, MongoDB keeps the record.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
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
});

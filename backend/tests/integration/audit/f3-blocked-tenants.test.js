// Purpose: J5 / audit-1 F3. Tenants whose oldest pending events wait behind a dead-lettered aggregate do not take the relay's tenant slots: other tenants' events are dispatched in the same round, the blocked events stay PENDING, and completing the dead letter (as a DLQ replay does) makes its tenant eligible again.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { OutboxEvent } from '../../../src/queues/models.js';
import { queueRepository } from '../../../src/queues/repository.js';

const minutesAgo = (/** @type {number} */ m) => new Date(Date.now() - m * 60_000);

describe('tenants blocked by dead letters (F3)', () => {
  it('30 blocked tenants do not stop a healthy tenant, and completing the dead letter releases its aggregate', async () => {
    const blocked = Array.from({ length: 30 }, () => new mongoose.Types.ObjectId());
    const docs = blocked.flatMap((orgId, i) => {
      const aggregateKey = `inventory:${orgId}:p:w:low_stock`;
      return [
        {
          orgId,
          eventType: 'inventory.low_stock',
          eventKey: `dl-${i}`,
          aggregateKey,
          status: 'DEAD_LETTER',
          payload: {},
          createdAt: minutesAgo(200),
        },
        {
          orgId,
          eventType: 'inventory.low_stock',
          eventKey: `wait-${i}`,
          aggregateKey,
          status: 'PENDING',
          payload: {},
          createdAt: minutesAgo(100 - i),
        },
      ];
    });
    const healthy = new mongoose.Types.ObjectId();
    docs.push({
      orgId: healthy,
      eventType: 'inventory.low_stock',
      eventKey: 'healthy',
      aggregateKey: `inventory:${healthy}:p:w:low_stock`,
      status: 'PENDING',
      payload: {},
      createdAt: minutesAgo(1),
    });
    await OutboxEvent.insertMany(docs);

    const round = await queueRepository.findDispatchableOutbox(25);
    expect(round.map((e) => e.eventKey)).toContain('healthy');
    expect(round.map((e) => e.eventKey).filter((k) => String(k).startsWith('wait-'))).toEqual([]);
    expect(await OutboxEvent.countDocuments({ eventKey: /^wait-/, status: 'PENDING' })).toBe(30);

    const dead = await OutboxEvent.findOne({ eventKey: 'dl-0' }).lean();
    await queueRepository.markOutboxCompleted({
      id: dead?._id,
      orgId: blocked[0],
      clearError: true,
    });
    expect((await OutboxEvent.findOne({ eventKey: 'wait-0' }).lean())?.status).toBe('PENDING');
    const next = await queueRepository.findDispatchableOutbox(25);
    expect(next.map((e) => e.eventKey)).toContain('wait-0');
  });
});

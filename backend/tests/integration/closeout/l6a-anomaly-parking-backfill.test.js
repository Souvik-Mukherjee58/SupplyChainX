// Purpose: overnight-5 L4/audit-3 L6. Anomaly checks dead-lettered before G6 have no parkOnDeadLetter flag, so they still park their stock position. A one-off backfill marks them as not parking: dry run by default, idempotent, and afterwards the waiting check is dispatched.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { migrateAnomalyCheckParking } from '../../../scripts/migrations/backfillAnomalyCheckParking.js';
import { OutboxEvent } from '../../../src/queues/models.js';
import { queueRepository } from '../../../src/queues/repository.js';

describe('backfill for old dead-lettered anomaly checks (audit-3 L6)', () => {
  it('marks them as not parking, so the next check of the position is dispatched', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const aggregateKey = `inventory:${orgId}:p:w:anomaly_check`;
    const base = Date.now() - 3600_000;
    // Written before G6: no parkOnDeadLetter field at all.
    await OutboxEvent.collection.insertMany([
      {
        orgId,
        eventType: 'inventory.anomaly_check',
        eventKey: 'old-dl',
        aggregateKey,
        status: 'DEAD_LETTER',
        payload: {},
        createdAt: new Date(base),
        updatedAt: new Date(base),
      },
      {
        orgId,
        eventType: 'inventory.anomaly_check',
        eventKey: 'waiting',
        aggregateKey,
        status: 'PENDING',
        payload: {},
        createdAt: new Date(base + 1000),
        updatedAt: new Date(base + 1000),
      },
    ]);
    const dispatchable = async () =>
      (await queueRepository.findDispatchableOutbox(100))
        .filter((e) => String(e.orgId) === String(orgId))
        .map((e) => e.eventKey);
    expect(await dispatchable()).toEqual([]);

    const dry = await migrateAnomalyCheckParking({ apply: false });
    expect(dry).toMatchObject({ apply: false, candidates: 2, updated: 0 });
    expect(await dispatchable()).toEqual([]);

    expect(await migrateAnomalyCheckParking({ apply: true })).toMatchObject({ updated: 2 });
    expect(await dispatchable()).toEqual(['waiting']);
    expect(await migrateAnomalyCheckParking({ apply: true })).toMatchObject({ candidates: 0 });
  });
});

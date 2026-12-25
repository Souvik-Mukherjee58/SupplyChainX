// Purpose: J6 / audit-2 G6. (a) The relay's tenant-heads query checks blockers once per pending aggregate, not once per pending event, so a backlog in one aggregate does not multiply its cost. (b) A dead-lettered anomaly check holds back nothing: anomaly checks are independent per movement, so the next movement's check for the same stock position is dispatched without waiting for a manual replay.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { OutboxEvent } from '../../../src/queues/models.js';
import { dispatchableQueries, queueRepository } from '../../../src/queues/repository.js';

/** The $lookup stage's examined keys in an aggregation explain (MongoDB 7.0 layout). */
function lookupKeysExamined(/** @type {any} */ explain) {
  const stages = explain.stages ?? explain.shards?.[Object.keys(explain.shards)[0]]?.stages ?? [];
  const lookup = stages.find((/** @type {any} */ s) => s.$lookup);
  return Number(lookup?.totalKeysExamined ?? 0) + Number(lookup?.totalDocsExamined ?? 0);
}

describe('outbox relay under a backlog (G6)', () => {
  it('checks blockers once per aggregate, not once per pending event', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const aggregateKey = `inventory:${orgId}:p:w:low_stock`;
    const base = Date.now() - 3600_000;
    await OutboxEvent.insertMany([
      {
        orgId,
        eventType: 'inventory.low_stock',
        eventKey: 'g6-dl',
        aggregateKey,
        status: 'DEAD_LETTER',
        payload: {},
        createdAt: new Date(base),
      },
      ...Array.from({ length: 300 }, (_, i) => ({
        orgId,
        eventType: 'inventory.low_stock',
        eventKey: `g6-${i}`,
        aggregateKey,
        status: 'PENDING',
        payload: {},
        createdAt: new Date(base + (i + 1) * 1000),
      })),
    ]);
    const explain = await /** @type {any} */ (dispatchableQueries.tenantHeads(25)).explain(
      'executionStats'
    );
    expect(lookupKeysExamined(explain)).toBeLessThanOrEqual(10);
  });

  it('a dead-lettered anomaly check does not hold back the next one for the same position', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'G6',
        name: 'Owner',
        email: `g6-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const orgId = reg.body.data.user.orgId;
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({ code: 'WH-G6', name: 'Hub', location: { city: 'Pune' }, capacityUnits: 100 });
    const prod = await request(app)
      .post('/api/v1/products')
      .set(auth)
      .send({ sku: 'SKU-G6', name: 'Part', category: 'parts', unitCostPaise: 100 });
    const receive = () =>
      request(app).post('/api/v1/inventory/movements').set(auth).send({
        type: 'receipt',
        warehouseId: wh.body.data._id,
        productId: prod.body.data._id,
        quantity: 5,
        unitCostPaise: 100,
      });
    expect((await receive()).status).toBe(201);
    // ML was down for longer than the retries: the first check is dead-lettered.
    await OutboxEvent.updateOne(
      { orgId, eventType: 'inventory.anomaly_check' },
      { $set: { status: 'DEAD_LETTER' } }
    );
    expect((await receive()).status).toBe(201);

    const round = await queueRepository.findDispatchableOutbox(100);
    const mine = round.filter((e) => String(e.orgId) === String(orgId));
    expect(mine.map((e) => e.eventType)).toEqual(['inventory.anomaly_check']);
  });
});

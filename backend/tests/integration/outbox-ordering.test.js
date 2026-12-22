// Purpose: Prove the outbox dispatches one event per aggregate at a time, in order, across retries and the dead-letter queue, while a poison event parks only its own aggregate.
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { OutboxEvent } from '../../src/queues/models.js';
import { dispatchOutboxEvents } from '../../src/queues/outboxDispatcher.js';
import { queueRepository } from '../../src/queues/repository.js';

const ORG = new mongoose.Types.ObjectId();

/** A queue double that records what was enqueued, in order. */
function recordingQueue() {
  /** @type {string[]} */
  const added = [];
  return {
    added,
    async add(/** @type {string} */ _name, /** @type {{ eventKey: string }} */ data) {
      added.push(data.eventKey);
      return {};
    },
  };
}

let clock = Date.parse('2026-03-01T00:00:00Z');
/** @param {string} eventKey @param {string | null} aggregateKey @param {string} [status] */
async function event(eventKey, aggregateKey, status = 'PENDING') {
  clock += 1000;
  const [doc] = await OutboxEvent.create([
    {
      orgId: ORG,
      eventType: 'test.echo',
      eventKey,
      aggregateKey,
      status,
      payload: {},
      createdAt: new Date(clock),
    },
  ]);
  return doc;
}

/** @param {import('mongoose').Types.ObjectId} id */
const complete = (id) => queueRepository.markOutboxCompleted({ id, orgId: ORG });
const statusOf = async (/** @type {string} */ eventKey) =>
  (await OutboxEvent.findOne({ eventKey }).lean())?.status;

/** Orgs whose outbox rows this file creates; removed afterwards so no PENDING row leaks. */
const orgsToClean = [ORG];
beforeEach(async () => {
  await OutboxEvent.deleteMany({ orgId: ORG });
});
afterAll(async () => {
  await OutboxEvent.deleteMany({ orgId: { $in: orgsToClean } });
});

describe('outbox per-aggregate ordering', () => {
  it('dispatches the events of one aggregate one at a time, oldest first', async () => {
    const a1 = await event('a1', 'agg-A');
    await event('a2', 'agg-A');
    await event('a3', 'agg-A');
    const queue = recordingQueue();

    await dispatchOutboxEvents({ queue });
    expect(queue.added).toEqual(['a1']);
    await dispatchOutboxEvents({ queue });
    expect(queue.added).toEqual(['a1']); // a1 still in flight (or being retried by BullMQ)

    await complete(a1._id);
    await dispatchOutboxEvents({ queue });
    expect(queue.added).toEqual(['a1', 'a2']);
    expect(await statusOf('a3')).toBe('PENDING');
  });

  it('different aggregates and unkeyed events are not held back by each other', async () => {
    await event('a1', 'agg-A');
    await event('a2', 'agg-A');
    await event('b1', 'agg-B');
    await event('n1', null);
    await event('n2', null);
    const queue = recordingQueue();
    await dispatchOutboxEvents({ queue });
    expect(queue.added).toEqual(['a1', 'b1', 'n1', 'n2']);
  });

  it('a dead-lettered event parks only its own aggregate until it is replayed', async () => {
    const poison = await event('p1', 'agg-P', 'DEAD_LETTER');
    await event('p2', 'agg-P');
    await event('q1', 'agg-Q');
    const queue = recordingQueue();

    await dispatchOutboxEvents({ queue });
    expect(queue.added).toEqual(['q1']);
    expect(await statusOf('p2')).toBe('PENDING');

    // DLQ replay marks the original outbox row COMPLETED (dlq/service.js), which releases p2.
    await complete(poison._id);
    await dispatchOutboxEvents({ queue });
    expect(queue.added).toEqual(['q1', 'p2']);
  });

  it('a failed enqueue leaves the event pending and records the error', async () => {
    await event('f1', 'agg-F');
    const failing = {
      async add() {
        throw new Error('redis unavailable');
      },
    };
    expect(await dispatchOutboxEvents({ queue: failing })).toBe(0);
    const row = await OutboxEvent.findOne({ eventKey: 'f1' }).lean();
    expect(row?.status).toBe('PENDING');
    expect(row?.lastError).toBe('redis unavailable');
    expect(row?.attempts).toBe(1);
  });

  it('a stock movement orders each kind of event per stock position, independently', async () => {
    const app = createApp({ config: loadConfig(process.env), apiRateLimitPerIp: 1000 });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'Outbox Order Org',
        name: 'Owner',
        email: `outbox-order-${Date.now()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const orgId = reg.body.data.user.orgId;
    orgsToClean.push(new mongoose.Types.ObjectId(String(orgId)));
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({
        code: 'WH-O',
        name: 'Order Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 100,
      });
    const prod = await request(app).post('/api/v1/products').set(auth).send({
      sku: 'SKU-O',
      name: 'Ordered',
      category: 'parts',
      unitCostPaise: 100,
      reorderPoint: 5,
    });
    const ids = { productId: prod.body.data._id, warehouseId: wh.body.data._id };
    await request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .send({ type: 'receipt', ...ids, quantity: 6, unitCostPaise: 100 });
    const issue = await request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .send({ type: 'issue', ...ids, quantity: 3 });
    expect(issue.status).toBe(201);

    const events = await OutboxEvent.find({
      orgId,
      'payload.movementId': issue.body.data.movement._id,
    })
      .sort({ createdAt: 1 })
      .lean();
    expect(events.map((e) => e.eventType)).toEqual([
      'inventory.anomaly_check',
      'inventory.low_stock',
    ]);
    const position = `inventory:${orgId}:${ids.productId}:${ids.warehouseId}`;
    expect(events.map((e) => e.aggregateKey)).toEqual([
      `${position}:anomaly_check`,
      `${position}:low_stock`,
    ]);
  });
});

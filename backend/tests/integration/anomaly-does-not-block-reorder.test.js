// Purpose: A failed or dead-lettered anomaly check must not hold back the low-stock reorder from the same stock movement.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Requisition } from '../../src/modules/procurement/model.js';
import { OutboxEvent } from '../../src/queues/models.js';
import { dispatchOutboxEvents } from '../../src/queues/outboxDispatcher.js';
import { createWorkflowHandlers } from '../../src/queues/workerHandlers.js';
import { handleWorkerFailure, processWorkerJob } from '../../src/queues/workerJobs.js';

/** A queue that records each enqueued job in the shape the worker receives. */
function recordingQueue() {
  /** @type {any[]} */
  const jobs = [];
  return {
    jobs,
    async add(/** @type {string} */ name, /** @type {any} */ data, /** @type {any} */ opts) {
      jobs.push({ id: opts.jobId, name, data, attemptsMade: 0, opts: { attempts: 1 } });
      return {};
    },
  };
}

/** ML is down for anomaly scoring; forecasts answer 503 so the reorder uses its fallback. */
const mlDown = /** @type {any} */ (
  async (/** @type {string} */ url) => {
    if (String(url).includes('/predict/inventory-anomaly')) throw new Error('connect ECONNREFUSED');
    return { ok: false, status: 503, json: async () => ({}) };
  }
);

async function lowStockMovement() {
  const config = loadConfig(process.env);
  const app = createApp({ config });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'Independent Org',
      name: 'Owner',
      email: `indep-${Date.now()}@test.dev`,
      password: 'StrongPassword123!',
    });
  const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(auth)
    .send({
      code: 'WH-I',
      name: 'Indep Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 500,
    });
  const prod = await request(app).post('/api/v1/products').set(auth).send({
    sku: 'SKU-I',
    name: 'Gasket',
    category: 'parts',
    unitCostPaise: 400,
    reorderPoint: 10,
    safetyStock: 5,
  });
  const ids = { warehouseId: wh.body.data._id, productId: prod.body.data._id };
  await request(app)
    .post('/api/v1/inventory/movements')
    .set(auth)
    .send({ type: 'receipt', ...ids, quantity: 12 });
  // Drain the receipt's own anomaly check so only the issue's events remain.
  await OutboxEvent.updateMany(
    { orgId: reg.body.data.user.orgId },
    { $set: { status: 'COMPLETED' } }
  );
  const issue = await request(app)
    .post('/api/v1/inventory/movements')
    .set(auth)
    .send({ type: 'issue', ...ids, quantity: 5 });
  expect(issue.status).toBe(201);
  return { config, orgId: reg.body.data.user.orgId };
}

describe('anomaly check and reorder from one stock movement', () => {
  it('a dead-lettered anomaly check (ML down) does not stop the reorder being drafted', async () => {
    const { config, orgId } = await lowStockMovement();
    const registry = createWorkflowHandlers({ config, fetchImpl: mlDown });
    const dlq = { add: async () => ({}) };

    // Run the relay and worker until nothing more can be dispatched.
    for (let round = 0; round < 5; round += 1) {
      const queue = recordingQueue();
      await dispatchOutboxEvents({ queue });
      if (queue.jobs.length === 0) break;
      for (const job of queue.jobs) {
        try {
          await processWorkerJob({ job, registry });
        } catch (err) {
          job.attemptsMade = 1; // the single attempt is spent
          await handleWorkerFailure({
            job,
            err: /** @type {Error} */ (err),
            logger: null,
            dlqQueue: dlq,
          });
        }
      }
    }

    const events = await OutboxEvent.find({ orgId }).lean();
    const byType = Object.fromEntries(events.map((e) => [e.eventType, e.status]));
    expect(byType['inventory.anomaly_check']).toBe('DEAD_LETTER');
    expect(byType['inventory.low_stock']).toBe('COMPLETED');
    expect(await Requisition.countDocuments({ orgId, source: 'auto_reorder' })).toBe(1);
  });

  it('while the anomaly check is still being retried, the reorder is already dispatched', async () => {
    const { orgId } = await lowStockMovement();
    const check = await OutboxEvent.findOne({ orgId, eventType: 'inventory.anomaly_check' });
    await OutboxEvent.updateOne({ _id: check?._id }, { $set: { status: 'DISPATCHED' } });

    const queue = recordingQueue();
    await dispatchOutboxEvents({ queue });
    expect(queue.jobs.map((j) => j.name)).toEqual(['inventory.low_stock']);
  });

  it('anomaly checks of one stock position still run one at a time, in order', async () => {
    const { orgId } = await lowStockMovement();
    const [first] = await OutboxEvent.find({
      orgId,
      eventType: 'inventory.anomaly_check',
      status: 'PENDING',
    }).lean();
    expect(first).toBeDefined();
    // A second check for the same position, queued after the first.
    await OutboxEvent.create([
      {
        ...first,
        _id: undefined,
        eventKey: `${first?.eventKey}-later`,
        createdAt: new Date(Date.now() + 60000),
      },
    ]);
    const queue = recordingQueue();
    await dispatchOutboxEvents({ queue });
    const checks = queue.jobs.filter((j) => j.name === 'inventory.anomaly_check');
    expect(checks.map((j) => j.data.eventKey)).toEqual([first?.eventKey]);
  });
});

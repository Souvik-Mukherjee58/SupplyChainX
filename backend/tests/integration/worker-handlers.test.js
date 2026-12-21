// Purpose: The worker's real workflow handlers, run on real outbox events: a low-stock event drafts one reorder, notifies the org over pub/sub once, and a redelivery changes nothing.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Requisition } from '../../src/modules/procurement/model.js';
import { OutboxEvent } from '../../src/queues/models.js';
import {
  createWorkflowHandlers,
  extractJobRequestId,
  resolveWorkerJobKey,
} from '../../src/queues/workerHandlers.js';
import { processWorkerJob } from '../../src/queues/workerJobs.js';

/** The job the outbox relay enqueues for an event (outboxDispatcher.js). */
function jobFor(/** @type {any} */ event) {
  return /** @type {any} */ ({
    id: `${event.orgId}_${event.eventKey}`,
    name: event.eventType,
    attemptsMade: 0,
    opts: { attempts: 3 },
    data: {
      outboxEventId: String(event._id),
      orgId: String(event.orgId),
      eventType: event.eventType,
      eventKey: event.eventKey,
      requestId: event.requestId ?? null,
      payload: event.payload,
    },
  });
}

async function lowStockEvent() {
  const config = loadConfig(process.env);
  const app = createApp({ config });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'Handler Org',
      name: 'Owner',
      email: `handlers-${Date.now()}@test.dev`,
      password: 'StrongPassword123!',
    });
  const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const orgId = reg.body.data.user.orgId;
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(auth)
    .send({
      code: 'WH-H',
      name: 'Handler Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 500,
    });
  const prod = await request(app).post('/api/v1/products').set(auth).send({
    sku: 'SKU-H',
    name: 'Seal',
    category: 'parts',
    unitCostPaise: 500,
    reorderPoint: 10,
    safetyStock: 5,
  });
  const ids = { warehouseId: wh.body.data._id, productId: prod.body.data._id };
  await request(app)
    .post('/api/v1/inventory/movements')
    .set(auth)
    .send({ type: 'receipt', ...ids, quantity: 12 });
  await request(app)
    .post('/api/v1/inventory/movements')
    .set(auth)
    .send({ type: 'issue', ...ids, quantity: 5 });
  const events = await OutboxEvent.find({ orgId }).lean();
  return { config, orgId, events };
}

describe('worker workflow handlers', () => {
  it('a low-stock job drafts one reorder, publishes once, and a redelivery is a no-op', async () => {
    const { config, orgId, events } = await lowStockEvent();
    const lowStock = events.find((e) => e.eventType === 'inventory.low_stock');
    expect(lowStock).toBeDefined();
    const publish = vi.fn(async () => 1);
    const info = vi.fn();
    const registry = createWorkflowHandlers({
      config,
      logger: /** @type {any} */ ({ info }),
      fetchImpl: /** @type {any} */ (async () => ({ ok: false, status: 503 })),
      redisPublisher: /** @type {any} */ ({ status: 'ready', publish }),
    });
    const job = jobFor(lowStock);

    const first = await processWorkerJob({ job, registry });
    const again = await processWorkerJob({ job, registry });

    expect(first).toMatchObject({ deduplicated: false });
    expect(again).toMatchObject({ deduplicated: true });
    expect(await Requisition.countDocuments({ orgId, source: 'auto_reorder' })).toBe(1);
    expect((await OutboxEvent.findById(lowStock?._id).lean())?.status).toBe('COMPLETED');
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: job.id, jobName: 'inventory.low_stock' }),
      'Executing low-stock workflow'
    );
    expect(publish).toHaveBeenCalledTimes(1);
    const [channel, message] = publish.mock.calls[0] ?? [];
    expect(channel).toBe('supplychainx:org_notifications');
    expect(JSON.parse(String(message))).toMatchObject({
      orgId: String(orgId),
      eventName: 'notification:created',
    });
  });

  it('an anomaly-check job with a normal score raises no alert and publishes nothing', async () => {
    const { config, events } = await lowStockEvent();
    const check = events.find((e) => e.eventType === 'inventory.anomaly_check');
    const publish = vi.fn(async () => 1);
    const registry = createWorkflowHandlers({
      config,
      fetchImpl: /** @type {any} */ (
        async () => ({
          ok: true,
          json: async () => ({
            isAnomaly: false,
            anomalyScore: 0.1,
            severity: 'normal',
            modelName: 'inventory_anomaly',
            modelVersion: 'v1',
            algorithm: 'robust_zscore',
            featureContributions: [],
          }),
        })
      ),
      redisPublisher: /** @type {any} */ ({ status: 'ready', publish }),
    });
    const res = await processWorkerJob({ job: jobFor(check), registry });
    expect(res).toMatchObject({ deduplicated: false });
    expect(publish).not.toHaveBeenCalled();
  });

  it('test handlers echo their payload or always fail', async () => {
    const registry = createWorkflowHandlers({ config: loadConfig(process.env) });
    const job = /** @type {any} */ ({ data: { payload: { n: 7 } } });
    expect(await registry['test.echo']?.(job, /** @type {any} */ (null))).toEqual({
      echoed: { n: 7 },
    });
    expect(
      await registry['test.echo']?.(/** @type {any} */ ({}), /** @type {any} */ (null))
    ).toEqual({
      echoed: null,
    });
    await expect(registry['test.fail_always']?.(job, /** @type {any} */ (null))).rejects.toThrow(
      'Intentional terminal worker test failure'
    );
  });

  it('job keys and request ids come from the event, then the payload, then the job id', () => {
    const j = (/** @type {any} */ data, id = 7) => /** @type {any} */ ({ name: 'x.y', id, data });
    expect(resolveWorkerJobKey(j({ eventKey: 'e', idempotencyKey: 'i' }))).toBe('e');
    expect(resolveWorkerJobKey(j({ idempotencyKey: 'i' }))).toBe('i');
    expect(resolveWorkerJobKey(j({}))).toBe('x.y:7');
    expect(extractJobRequestId(j({ requestId: 'top', payload: { requestId: 'nested' } }))).toBe(
      'top'
    );
    expect(extractJobRequestId(j({ payload: { requestId: 'nested' } }))).toBe('nested');
    expect(extractJobRequestId(j({ payload: { requestId: 42 } }))).toBe(null);
    expect(extractJobRequestId(j(undefined))).toBe(null);
  });

  it('an anomaly check fails, and so retries, when the ML service is unreachable or unconfigured', async () => {
    const { config, events } = await lowStockEvent();
    const check = events.find((e) => e.eventType === 'inventory.anomaly_check');
    const unreachable = createWorkflowHandlers({
      config,
      fetchImpl: /** @type {any} */ (
        async () => {
          throw new Error('connect ECONNREFUSED');
        }
      ),
    });
    await expect(processWorkerJob({ job: jobFor(check), registry: unreachable })).rejects.toThrow(
      'ECONNREFUSED'
    );
    const unconfigured = createWorkflowHandlers({
      config: { ...config, ML_INTERNAL_TOKEN: '' },
      fetchImpl: /** @type {any} */ (vi.fn()),
    });
    await expect(processWorkerJob({ job: jobFor(check), registry: unconfigured })).rejects.toThrow(
      'ML_SERVICE_URL is required for Workflow C anomaly detection'
    );
    expect((await OutboxEvent.findById(check?._id).lean())?.status).toBe('PENDING');
  });
});

// Purpose: B2. A worker job's external side effects (ML calls, real-time publish) happen outside its database transaction: ML is called once before the transaction, and the notification is published only after commit. A transient retry repeats neither; a publish failure after commit keeps the data, is logged and metered, and is retried on redelivery; a rolled-back transaction publishes nothing. Runs on the real MongoDB replica set.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { metricsRegistry } from '../../src/observability/metrics.js';
import { Requisition } from '../../src/modules/procurement/model.js';
import { AnomalyAlert } from '../../src/modules/anomalies/model.js';
import { dispatchOutboxEvents } from '../../src/queues/outboxDispatcher.js';
import { createWorkflowHandlers } from '../../src/queues/workerHandlers.js';
import { processWorkerJob } from '../../src/queues/workerJobs.js';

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

/** Counts ML calls per endpoint; anomaly scoring flags the movement, forecasting answers. */
function countingMl() {
  const calls = { forecast: 0, anomaly: 0 };
  const fetchImpl = /** @type {any} */ (
    async (/** @type {string} */ url) => {
      if (String(url).includes('/predict/inventory-anomaly')) {
        calls.anomaly += 1;
        return new Response(
          JSON.stringify({
            isAnomaly: true,
            anomalyScore: 0.9,
            severity: 'warning',
            modelName: 'inventory_anomaly',
            modelVersion: 'v-test',
            algorithm: 'robust_zscore',
            isBaseline: true,
            isSyntheticData: true,
            datasetLabel: 'synthetic',
            metrics: {},
            featureContributions: [{ feature: 'qty', value: 5, contribution: 3 }],
          }),
          { status: 200 }
        );
      }
      calls.forecast += 1;
      return new Response(
        JSON.stringify({ totalPredictedQty: 70, algorithm: 'test', modelVersion: 'v-test' }),
        { status: 200 }
      );
    }
  );
  return { calls, fetchImpl };
}

/** A ready Redis publisher stand-in that records what was published. */
function recordingPublisher({ failFirst = false } = {}) {
  /** @type {any[]} */
  const published = [];
  let failed = false;
  return {
    published,
    status: 'ready',
    publish: vi.fn(async (/** @type {string} */ _channel, /** @type {string} */ msg) => {
      if (failFirst && !failed) {
        failed = true;
        throw new Error('redis publish failed');
      }
      published.push(JSON.parse(msg));
      return 1;
    }),
  };
}

const transientOnce = () => {
  let thrown = false;
  return async () => {
    if (thrown) return;
    thrown = true;
    throw Object.assign(new Error('simulated write conflict'), {
      errorLabels: ['TransientTransactionError'],
    });
  };
};

/** One issue movement that leaves stock under the reorder point: an anomaly check and a reorder. */
async function lowStockJobs() {
  const config = loadConfig(process.env);
  const app = createApp({ config });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'After Commit Org',
      name: 'Owner',
      email: `after-commit-${Date.now()}-${Math.random()}@test.dev`,
      password: 'StrongPassword123!',
    });
  const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(auth)
    .send({
      code: 'WH-AC',
      name: 'Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 500,
    });
  const prod = await request(app).post('/api/v1/products').set(auth).send({
    sku: 'SKU-AC',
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
  // Leave only the issue's events to dispatch.
  const { OutboxEvent } = await import('../../src/queues/models.js');
  await OutboxEvent.updateMany(
    { orgId: reg.body.data.user.orgId },
    { $set: { status: 'COMPLETED' } }
  );
  await request(app)
    .post('/api/v1/inventory/movements')
    .set(auth)
    .send({ type: 'issue', ...ids, quantity: 5 });
  const queue = recordingQueue();
  await dispatchOutboxEvents({ queue });
  const byName = Object.fromEntries(queue.jobs.map((j) => [j.name, j]));
  return {
    config,
    orgId: reg.body.data.user.orgId,
    reorder: byName['inventory.low_stock'],
    anomaly: byName['inventory.anomaly_check'],
  };
}

const postCommitFailures = async () => {
  const metric = await metricsRegistry
    .getSingleMetric('supplychainx_post_commit_failures_total')
    ?.get();
  return metric?.values.reduce((sum, v) => sum + v.value, 0) ?? 0;
};

describe('side effects only after commit (B2)', () => {
  it('a transient retry calls ML once and publishes once (reorder and anomaly)', async () => {
    const { config, orgId, reorder, anomaly } = await lowStockJobs();
    const ml = countingMl();
    const publisher = recordingPublisher();
    const registry = createWorkflowHandlers({
      config,
      fetchImpl: ml.fetchImpl,
      redisPublisher: /** @type {any} */ (publisher),
    });

    await processWorkerJob({ job: reorder, registry, onBeforeCommitHook: transientOnce() });
    await processWorkerJob({ job: anomaly, registry, onBeforeCommitHook: transientOnce() });

    expect(ml.calls).toEqual({ forecast: 1, anomaly: 1 });
    expect(await Requisition.countDocuments({ orgId, source: 'auto_reorder' })).toBe(1);
    expect(await AnomalyAlert.countDocuments({ orgId })).toBe(1);
    expect(publisher.published).toHaveLength(2);
  });

  it('a publish that fails after commit keeps the data, is logged and metered, and is retried on redelivery', async () => {
    const { config, orgId, reorder } = await lowStockJobs();
    const ml = countingMl();
    const publisher = recordingPublisher({ failFirst: true });
    const registry = createWorkflowHandlers({
      config,
      fetchImpl: ml.fetchImpl,
      redisPublisher: /** @type {any} */ (publisher),
    });
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const failuresBefore = await postCommitFailures();

    await expect(processWorkerJob({ job: reorder, registry, logger })).rejects.toThrow(
      'redis publish failed'
    );
    // Committed despite the failed publish.
    expect(await Requisition.countDocuments({ orgId, source: 'auto_reorder' })).toBe(1);
    expect(publisher.published).toHaveLength(0);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: reorder.id }),
      expect.stringMatching(/after commit/i)
    );
    expect(await postCommitFailures()).toBe(failuresBefore + 1);

    // Redelivery (BullMQ retry): the work is not redone, only the publish.
    await processWorkerJob({ job: reorder, registry, logger });
    expect(publisher.published).toHaveLength(1);
    expect(ml.calls.forecast).toBe(1);
    expect(await Requisition.countDocuments({ orgId, source: 'auto_reorder' })).toBe(1);

    // A further redelivery publishes nothing more.
    await processWorkerJob({ job: reorder, registry, logger });
    expect(publisher.published).toHaveLength(1);
  });

  it('a rolled-back transaction publishes nothing', async () => {
    const { config, orgId, reorder, anomaly } = await lowStockJobs();
    const ml = countingMl();
    const publisher = recordingPublisher();
    const registry = createWorkflowHandlers({
      config,
      fetchImpl: ml.fetchImpl,
      redisPublisher: /** @type {any} */ (publisher),
    });
    const boom = async () => {
      throw new Error('abort before commit');
    };

    await expect(
      processWorkerJob({ job: reorder, registry, onBeforeCommitHook: boom })
    ).rejects.toThrow('abort before commit');
    await expect(
      processWorkerJob({ job: anomaly, registry, onBeforeCommitHook: boom })
    ).rejects.toThrow('abort before commit');

    expect(await Requisition.countDocuments({ orgId, source: 'auto_reorder' })).toBe(0);
    expect(await AnomalyAlert.countDocuments({ orgId })).toBe(0);
    expect(publisher.publish).not.toHaveBeenCalled();
  });
});

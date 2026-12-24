// Purpose: When the ML service says a SKU has too little history to forecast, the reorder falls back to its own history-based estimate instead of treating it as zero demand.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Requisition } from '../../src/modules/procurement/model.js';
import { OutboxEvent } from '../../src/queues/models.js';
import { createWorkflowHandlers } from '../../src/queues/workerHandlers.js';
import { processWorkerJob } from '../../src/queues/workerJobs.js';

/** @param {{ status: string, historyWeeks: number, totalPredictedQty: number, method?: string, stratum?: string, leadTimeDemand?: object }} answer */
const mlAnswering = (answer) =>
  /** @type {any} */ (
    async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        sku: 'SKU-C',
        horizonDays: 14,
        granularity: 'weekly',
        modelName: 'demand_forecast',
        modelVersion: 'v1',
        algorithm: 'random_forest',
        isBaseline: false,
        metrics: {},
        forecast: [],
        featureContributions: [],
        ...answer,
      }),
    })
  );

async function lowStockJob() {
  const config = loadConfig(process.env);
  const app = createApp({ config });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'Cold Org',
      name: 'Owner',
      email: `cold-${Date.now()}@test.dev`,
      password: 'StrongPassword123!',
    });
  const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const orgId = reg.body.data.user.orgId;
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(auth)
    .send({
      code: 'WH-C',
      name: 'Cold Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 500,
    });
  const prod = await request(app).post('/api/v1/products').set(auth).send({
    sku: 'SKU-C',
    name: 'New Part',
    category: 'parts',
    unitCostPaise: 100,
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
  const event = await OutboxEvent.findOne({ orgId, eventType: 'inventory.low_stock' }).lean();
  const job = /** @type {any} */ ({
    id: `job-${orgId}`,
    name: 'inventory.low_stock',
    attemptsMade: 0,
    opts: {},
    data: {
      outboxEventId: String(event?._id),
      orgId,
      eventKey: event?.eventKey,
      payload: event?.payload,
    },
  });
  return { config, orgId, job };
}

describe('reorder when the forecast has too little history', () => {
  it('uses the historical fallback, not a zero ML forecast', async () => {
    const { config, orgId, job } = await lowStockJob();
    const registry = createWorkflowHandlers({
      config,
      fetchImpl: mlAnswering({
        status: 'insufficient_history',
        historyWeeks: 1,
        totalPredictedQty: 0,
      }),
    });
    await processWorkerJob({ job, registry });
    const req = await Requisition.findOne({ orgId, source: 'auto_reorder' }).lean();
    expect(req?.notes).toContain('historical_fallback');
    expect(req?.notes).not.toContain('ml_forecast');
  });

  it('still uses the ML forecast when it has enough history', async () => {
    const { config, orgId, job } = await lowStockJob();
    const registry = createWorkflowHandlers({
      config,
      fetchImpl: mlAnswering({ status: 'ok', historyWeeks: 12, totalPredictedQty: 30 }),
    });
    await processWorkerJob({ job, registry });
    const req = await Requisition.findOne({ orgId, source: 'auto_reorder' }).lean();
    expect(req?.notes).toContain('ml_forecast');
  });
});

describe('reorder uses the forecast the per-stratum policy selected (G1)', () => {
  it('a baseline chosen by the policy drives the quantity, and the draft says which method', async () => {
    const { config, orgId, job } = await lowStockJob();
    const registry = createWorkflowHandlers({
      config,
      fetchImpl: mlAnswering({
        status: 'ok',
        historyWeeks: 30,
        totalPredictedQty: 40,
        method: 'moving_average_8w',
        stratum: 'intermittent',
        leadTimeDemand: {
          serviceLevel: 0.95,
          protectionDays: 21,
          mean: 40,
          quantile: 45,
          method: 'markov_bootstrap',
        },
      }),
    });
    await processWorkerJob({ job, registry });
    const req = await Requisition.findOne({ orgId, source: 'auto_reorder' }).lean();
    expect(req?.notes).toContain('ml_forecast: moving_average_8w@v1');
    // H1: up to the quantile of 45 - 7 in stock.
    expect(req?.items[0]?.quantity).toBe(38);
  });

  it('the model, when the policy keeps it, is recorded with its algorithm', async () => {
    const { config, orgId, job } = await lowStockJob();
    const registry = createWorkflowHandlers({
      config,
      fetchImpl: mlAnswering({
        status: 'ok',
        historyWeeks: 30,
        totalPredictedQty: 40,
        method: 'model',
        stratum: 'fast',
      }),
    });
    await processWorkerJob({ job, registry });
    const req = await Requisition.findOne({ orgId, source: 'auto_reorder' }).lean();
    expect(req?.notes).toContain('ml_forecast: random_forest@v1');
  });
});

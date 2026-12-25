// Purpose: H1. Automatic reorders order up to the lead-time demand quantile at the target service level (the product's, else the org's, else 95%), over lead time plus review period, after stock on hand and on order; the requisition stores what the quantity was computed from; a missing supplier lead time uses the default and is flagged.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Requisition } from '../../src/modules/procurement/model.js';
import { Supplier } from '../../src/modules/suppliers/model.js';
import { OutboxEvent } from '../../src/queues/models.js';
import { createWorkflowHandlers } from '../../src/queues/workerHandlers.js';
import { processWorkerJob } from '../../src/queues/workerJobs.js';

/**
 * An ML service that answers every forecast with `leadTimeDemand` and records each request.
 * @param {{ mean: number, quantile: number, method: string } | null} leadTimeDemand
 */
function mlAnswering(leadTimeDemand) {
  /** @type {any[]} */
  const bodies = [];
  const fetchImpl = /** @type {any} */ (
    async (/** @type {string} */ _url, /** @type {any} */ init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          sku: body.sku,
          horizonDays: body.horizonDays,
          granularity: 'weekly',
          modelName: 'demand_forecast',
          modelVersion: 'v9',
          algorithm: 'xgboost',
          isBaseline: false,
          metrics: {},
          forecast: [],
          featureContributions: [],
          status: 'ok',
          historyWeeks: 30,
          totalPredictedQty: 12,
          method: 'model',
          stratum: 'medium',
          leadTimeDemand: leadTimeDemand && {
            ...leadTimeDemand,
            serviceLevel: body.serviceLevel,
            protectionDays: body.protectionDays,
          },
        }),
      };
    }
  );
  return { fetchImpl, bodies };
}

const mlDown = /** @type {any} */ (async () => new Response('{}', { status: 503 }));

/**
 * An org whose product drops to 7 units (reorder point 10).
 * @param {{ supplierLeadTimeDays?: number | null, productServiceLevel?: number, orgServiceLevel?: number }} [opts]
 */
async function lowStock(opts = {}) {
  const config = loadConfig(process.env);
  const app = createApp({ config });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'Service Org',
      name: 'Owner',
      email: `sl-${Date.now()}-${Math.random()}@test.dev`,
      password: 'StrongPassword123!',
    });
  const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const orgId = reg.body.data.user.orgId;
  if (opts.orgServiceLevel !== undefined) {
    const res = await request(app)
      .patch('/api/v1/procurement/reorder-settings')
      .set(auth)
      .send({ serviceLevel: opts.orgServiceLevel });
    expect(res.status).toBe(200);
  }
  let preferredSupplierId = null;
  if (opts.supplierLeadTimeDays !== undefined) {
    const sup = await Supplier.create({
      orgId,
      code: 'SUP-SL',
      name: 'Lead Supplier',
      category: 'parts',
      contact: { name: 'C', email: 'c@sup.test' },
      leadTimeDays: 5,
    });
    if (opts.supplierLeadTimeDays === null) {
      // A supplier written before lead times were required: no lead time on the document.
      await Supplier.collection.updateOne({ _id: sup._id }, { $unset: { leadTimeDays: '' } });
    }
    preferredSupplierId = String(sup._id);
  }
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(auth)
    .send({
      code: 'WH-SL',
      name: 'Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 500,
    });
  const prod = await request(app)
    .post('/api/v1/products')
    .set(auth)
    .send({
      sku: 'SKU-SL',
      name: 'Bearing',
      category: 'parts',
      unitCostPaise: 100,
      reorderPoint: 10,
      safetyStock: 5,
      preferredSupplierId,
      ...(opts.productServiceLevel !== undefined ? { serviceLevel: opts.productServiceLevel } : {}),
    });
  expect(prod.status).toBe(201);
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
  /** @param {any} fetchImpl */
  const run = async (fetchImpl) => {
    await processWorkerJob({ job, registry: createWorkflowHandlers({ config, fetchImpl }) });
    return Requisition.findOne({ orgId, source: 'auto_reorder' }).lean();
  };
  return { app, auth, orgId, run };
}

describe('reorders order up to the lead-time demand quantile (H1)', () => {
  it('asks ML for the 95% quantile over lead time plus review, and orders up to it', async () => {
    const { run } = await lowStock({ supplierLeadTimeDays: 5 });
    const ml = mlAnswering({ mean: 20, quantile: 30.4, method: 'normal' });
    const req = await run(ml.fetchImpl);
    expect(ml.bodies[0]).toMatchObject({ serviceLevel: 0.95, protectionDays: 12, horizonDays: 12 });
    // R6: the forecast is made as of today, so weeks without demand since the last sale count.
    expect(ml.bodies[0].asOf).toBe(new Date().toISOString().slice(0, 10));
    // ceil(30.4) = 31 - 7 on hand - 0 on order.
    expect(req?.items[0]?.quantity).toBe(24);
    expect(req?.reorderPlan).toMatchObject({
      serviceLevel: 0.95,
      reorderLevel: 31,
      quantile: 30.4,
      quantileMethod: 'normal',
      leadTimeDemandMean: 20,
      leadTimeDays: 5,
      leadTimeDefaulted: false,
      reviewPeriodDays: 7,
      protectionDays: 12,
      onHand: 7,
      onOrder: 0,
      suggestedQty: 24,
      forecastSource: 'ml_forecast',
      forecastModel: 'xgboost@v9',
    });
    expect(req?.notes).toContain('normal quantile of demand at 95% service over 12d');
  });

  it('uses the product override, then the org setting', async () => {
    const withOverride = await lowStock({ productServiceLevel: 0.99, orgServiceLevel: 0.9 });
    const ml1 = mlAnswering({ mean: 20, quantile: 40, method: 'normal' });
    expect((await withOverride.run(ml1.fetchImpl))?.reorderPlan?.serviceLevel).toBe(0.99);
    expect(ml1.bodies[0].serviceLevel).toBe(0.99);

    const orgOnly = await lowStock({ orgServiceLevel: 0.9 });
    const ml2 = mlAnswering({ mean: 20, quantile: 25, method: 'normal' });
    expect((await orgOnly.run(ml2.fetchImpl))?.reorderPlan?.serviceLevel).toBe(0.9);
    expect(ml2.bodies[0].serviceLevel).toBe(0.9);
  });

  it.each([
    ['no supplier is linked', {}],
    ['the supplier has no lead time', { supplierLeadTimeDays: null }],
  ])('defaults the lead time and flags the draft when %s', async (_label, opts) => {
    const { run } = await lowStock(opts);
    const ml = mlAnswering({ mean: 20, quantile: 30, method: 'normal' });
    const req = await run(ml.fetchImpl);
    expect(ml.bodies[0].protectionDays).toBe(21);
    expect(req?.reorderPlan).toMatchObject({ leadTimeDays: 14, leadTimeDefaulted: true });
    expect(req?.notes).toContain('default: no supplier lead time');
  });

  it('without ML, orders up to the history-only level and names that method', async () => {
    const { run } = await lowStock({ supplierLeadTimeDays: 5 });
    const req = await run(mlDown);
    expect(req?.reorderPlan).toMatchObject({
      quantileMethod: 'mean_plus_safety_stock',
      forecastSource: 'historical_fallback',
      onHand: 7,
    });
    // One week of history (5 units) is too little to measure spread: 5 a week over 12 days
    // plus the product's safety stock of 5.
    expect(req?.reorderPlan?.quantile).toBeCloseTo((5 * 12) / 7 + 5, 1);
    // ceil(13.57) = 14 - 7 on hand.
    expect(req?.items[0]?.quantity).toBe(7);
  });

  it('an ML version that sends no quantile falls back to the history-only level', async () => {
    const { run } = await lowStock({ supplierLeadTimeDays: 5 });
    const req = await run(mlAnswering(null).fetchImpl);
    expect(req?.reorderPlan).toMatchObject({
      quantileMethod: 'mean_plus_safety_stock',
      forecastSource: 'ml_forecast',
    });
  });

  it('orders nothing when stock on hand already reaches the level', async () => {
    const { run, orgId } = await lowStock({ supplierLeadTimeDays: 5 });
    const req = await run(mlAnswering({ mean: 3, quantile: 6, method: 'normal' }).fetchImpl);
    expect(req).toBeNull();
    expect(await Requisition.countDocuments({ orgId, source: 'auto_reorder' })).toBe(0);
  });
});

describe('reorder settings (H1)', () => {
  it('reads defaults, updates them with an audit record, and validates input', async () => {
    const { app, auth } = await lowStock();
    const initial = await request(app).get('/api/v1/procurement/reorder-settings').set(auth);
    expect(initial.body.data).toEqual({ serviceLevel: 0.95, reviewPeriodDays: 7 });

    const updated = await request(app)
      .patch('/api/v1/procurement/reorder-settings')
      .set(auth)
      .send({ reviewPeriodDays: 14 });
    expect(updated.body.data).toEqual({ serviceLevel: 0.95, reviewPeriodDays: 14 });

    for (const bad of [{}, { serviceLevel: 0.999 }, { serviceLevel: 0.4 }, { other: 1 }]) {
      const res = await request(app)
        .patch('/api/v1/procurement/reorder-settings')
        .set(auth)
        .send(bad);
      expect(res.status).toBe(400);
    }
    const audit = await request(app)
      .get('/api/v1/audit')
      .query({ action: 'org.reorder_settings_update' })
      .set(auth);
    expect(audit.status).toBe(200);
  });

  it('a product rejects a service level outside the supported range', async () => {
    const { app, auth } = await lowStock();
    const res = await request(app).post('/api/v1/products').set(auth).send({
      sku: 'SKU-BAD',
      name: 'Bad',
      category: 'parts',
      unitCostPaise: 1,
      serviceLevel: 1,
    });
    expect(res.status).toBe(400);
  });
});

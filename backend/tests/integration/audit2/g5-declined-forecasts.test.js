// Purpose: J6 / audit-2 G5. A forecast the ML service declined to make (insufficient history) is not a prediction of zero: it is not logged, it is not scored by forecast accuracy (older such logs included), and it is never served as the "last known forecast" during an outage.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { PredictionLog } from '../../../src/modules/anomalies/model.js';
import { analyticsRepository } from '../../../src/modules/analytics/repository.js';
import { StockMovement } from '../../../src/modules/inventory/model.js';

/** @type {'declined' | 'down'} */
let mode = 'declined';
const fetchImpl = /** @type {any} */ (
  async (/** @type {string} */ _url, /** @type {any} */ init) => {
    if (mode === 'down') throw new TypeError('fetch failed');
    return new Response(
      JSON.stringify({
        sku: 'SKU-G5',
        horizonDays: JSON.parse(init.body).horizonDays,
        granularity: 'weekly',
        modelName: 'demand_forecast',
        modelVersion: 'v1',
        algorithm: 'xgboost',
        isBaseline: false,
        metrics: {},
        totalPredictedQty: 0,
        forecast: [],
        featureContributions: [],
        status: 'insufficient_history',
        historyWeeks: 1,
        method: 'none',
        stratum: 'unclassified',
        leadTimeDemand: null,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
);

describe('declined forecasts (G5)', () => {
  it('are returned as declined, never logged, and never served as a fallback', async () => {
    mode = 'declined';
    const app = createApp({ config: loadConfig(process.env), fetchImpl });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'G5',
        name: 'Owner',
        email: `g5-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const prod = await request(app)
      .post('/api/v1/products')
      .set(auth)
      .send({ sku: 'SKU-G5', name: 'Part', category: 'parts', unitCostPaise: 100 });
    const ask = () =>
      request(app)
        .post('/api/v1/forecast/demand')
        .set(auth)
        .send({ productId: prod.body.data._id, horizonDays: 14 });

    const declined = await ask();
    expect(declined.status).toBe(200);
    expect(declined.body.data.status).toBe('insufficient_history');
    expect(await PredictionLog.countDocuments({ orgId: reg.body.data.user.orgId })).toBe(0);

    mode = 'down';
    expect((await ask()).status).toBe(503);
  });

  it('older declined logs are not scored as predictions of zero', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const productId = new mongoose.Types.ObjectId();
    const created = new Date(Date.now() - 20 * 86400000);
    await PredictionLog.insertMany([
      {
        orgId,
        modelName: 'demand_forecast',
        modelVersion: 'v1',
        algorithm: 'xgboost',
        entityType: 'product',
        entityId: String(productId),
        inputsHash: 'h',
        inputs: {},
        output: {
          totalPredictedQty: 0,
          forecast: [],
          targetEndDate: new Date(created.getTime() + 14 * 86400000),
          warehouseId: null,
        },
        createdAt: created,
      },
    ]);
    await StockMovement.collection.insertMany([
      {
        orgId,
        productId,
        warehouseId: new mongoose.Types.ObjectId(),
        type: 'issue',
        quantityDelta: -9,
        createdAt: new Date(created.getTime() + 86400000),
      },
    ]);
    const { totals, kpis } = await analyticsRepository.aggregateAnalytics({ orgId });
    expect(totals.evaluatedForecastCount).toBe(0);
    expect(kpis.forecastAccuracyRate).toBeNull();
  });
});

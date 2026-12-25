// Purpose: J5 / audit-1 F18. The "last known forecast" fallback only stands in for the same request (product, warehouse and horizon) and only when ML is unavailable: a forecast for another warehouse or horizon is never returned, and an ML 4xx (a rejected request) is reported, not hidden behind a cached answer.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';

/** @type {'ok' | 'down' | 'reject'} */
let mode = 'ok';
const fetchImpl = /** @type {any} */ (
  async (/** @type {string} */ _url, /** @type {any} */ init) => {
    if (mode === 'down') throw new TypeError('fetch failed');
    if (mode === 'reject') {
      return new Response(JSON.stringify({ detail: 'bad input' }), { status: 422 });
    }
    const { horizonDays } = JSON.parse(init.body);
    return new Response(
      JSON.stringify({
        sku: 'SKU-F18',
        horizonDays,
        granularity: 'weekly',
        modelName: 'demand_forecast',
        modelVersion: 'v1',
        algorithm: 'xgboost',
        isBaseline: false,
        metrics: {},
        totalPredictedQty: horizonDays,
        forecast: [{ date: '2026-12-28', predictedQty: 1, lowerBound: 0, upperBound: 2 }],
        featureContributions: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
);

describe('forecast fallback scope (F18)', () => {
  it('falls back only to a forecast for the same warehouse and horizon, and only on an outage', async () => {
    mode = 'ok';
    const app = createApp({ config: loadConfig(process.env), fetchImpl });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'F18',
        name: 'Owner',
        email: `f18-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const warehouse = async (/** @type {string} */ code) =>
      (
        await request(app)
          .post('/api/v1/warehouses')
          .set(auth)
          .send({ code, name: code, location: { city: 'Pune', country: 'IN' }, capacityUnits: 10 })
      ).body.data._id;
    const [whA, whB] = [await warehouse('WH-A'), await warehouse('WH-B')];
    const prod = await request(app)
      .post('/api/v1/products')
      .set(auth)
      .send({ sku: 'SKU-F18', name: 'Part', category: 'parts', unitCostPaise: 100 });
    const forecast = (/** @type {string} */ warehouseId, /** @type {number} */ horizonDays) =>
      request(app)
        .post('/api/v1/forecast/demand')
        .set(auth)
        .send({ productId: prod.body.data._id, warehouseId, horizonDays });

    expect((await forecast(whA, 28)).status).toBe(200);

    mode = 'down';
    expect((await forecast(whB, 28)).status).toBe(503);
    expect((await forecast(whA, 7)).status).toBe(503);
    const sameRequest = await forecast(whA, 28);
    expect(sameRequest.status).toBe(200);
    expect(sameRequest.body.data).toMatchObject({ stale: true, totalPredictedQty: 28 });

    mode = 'reject';
    const rejected = await forecast(whA, 28);
    expect(rejected.status).toBe(502);
    expect(rejected.body.error.code).toBe('ML_SERVICE_ERROR');
  });
});

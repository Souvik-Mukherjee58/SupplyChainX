// Purpose: overnight-5 L4/audit-3 L2. The last known forecast served during an ML outage keeps the history status it was made with (status, historyWeeks), so a forecast built on little history still carries its low-history warning.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';

/** @type {'ok' | 'down'} */
let mode = 'ok';
const fetchImpl = /** @type {any} */ (
  async () => {
    if (mode === 'down') throw new TypeError('fetch failed');
    return new Response(
      JSON.stringify({
        sku: 'SKU-L2A',
        horizonDays: 14,
        granularity: 'weekly',
        modelName: 'demand_forecast',
        modelVersion: 'v1',
        algorithm: 'moving_average_8w',
        isBaseline: true,
        metrics: {},
        totalPredictedQty: 6,
        forecast: [{ date: '2026-12-28', predictedQty: 3, lowerBound: 1, upperBound: 5 }],
        featureContributions: [],
        status: 'low_history',
        historyWeeks: 3,
        method: 'moving_average_8w',
        stratum: 'slow',
        leadTimeDemand: null,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
);

describe('fallback forecast history status (audit-3 L2)', () => {
  it('the cached forecast keeps its low-history status', async () => {
    mode = 'ok';
    const app = createApp({ config: loadConfig(process.env), fetchImpl });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'L2A',
        name: 'Owner',
        email: `l2a-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const prod = await request(app)
      .post('/api/v1/products')
      .set(auth)
      .send({ sku: 'SKU-L2A', name: 'Part', category: 'parts', unitCostPaise: 100 });
    const ask = () =>
      request(app)
        .post('/api/v1/forecast/demand')
        .set(auth)
        .send({ productId: prod.body.data._id, horizonDays: 14 });
    expect((await ask()).status).toBe(200);
    mode = 'down';
    const fallback = await ask();
    expect(fallback.status).toBe(200);
    expect(fallback.body.data).toMatchObject({
      stale: true,
      status: 'low_history',
      historyWeeks: 3,
    });
  });
});

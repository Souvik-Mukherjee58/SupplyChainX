// Purpose: J5 / audit-1 F8. The interactive forecast tells the ML service the day it is made for (asOf), like the reorder path, so weeks without sales up to today count as zeros and the forecast's dates start from today, not from the last sale.
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';

describe('interactive forecast asOf (F8)', () => {
  it('sends today as asOf to the ML forecast endpoint', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        sku: 'SKU-F8',
        horizonDays: 14,
        granularity: 'weekly',
        modelName: 'demand_forecast',
        modelVersion: 'v1',
        algorithm: 'seasonal_naive',
        isBaseline: true,
        metrics: {},
        totalPredictedQty: 4,
        forecast: [{ date: '2026-12-28', predictedQty: 2, lowerBound: 1, upperBound: 3 }],
        featureContributions: [],
      }),
    });
    const app = createApp({ config: loadConfig(process.env), fetchImpl: mockFetch });
    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'F8 Org',
      name: 'Owner',
      email: 'f8@test.local',
      password: 'StrongPassword123!',
    });
    const token = reg.body.data.accessToken;
    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .send({ sku: 'SKU-F8', name: 'Item', category: 'hardware', unitCostPaise: 100 });

    const res = await request(app)
      .post('/api/v1/forecast/demand')
      .set('Authorization', `Bearer ${token}`)
      .send({ productId: prod.body.data._id, horizonDays: 14 });
    expect(res.status).toBe(200);
    const [, init] = mockFetch.mock.calls[0];
    expect(JSON.parse(init.body).asOf).toBe(new Date().toISOString().slice(0, 10));
  });
});

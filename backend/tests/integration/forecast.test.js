import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';

describe('Forecast Module (1.9)', () => {
  let mockFetch;
  let app;
  let tokenA;
  let tokenB;
  let productId;

  beforeEach(async () => {
    mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        sku: 'SKU-FC-1',
        horizonDays: 14,
        granularity: 'weekly',
        modelName: 'demand_forecast',
        modelVersion: 'v20261211',
        algorithm: 'seasonal_naive',
        isBaseline: true,
        metrics: {
          wape: 0.35,
          mase: 1.0,
          mae: 12.1,
          rmse: 18.4,
          smape: 30.0,
          empirical_coverage_80: 0.8,
        },
        totalPredictedQty: 20,
        forecast: [{ date: '2026-12-14', predictedQty: 10, lowerBound: 6, upperBound: 14 }],
        featureContributions: [{ feature: 'lag_1w', value: 10, contribution: 2.1 }],
      }),
    });

    app = createApp({ config: loadConfig(process.env), fetchImpl: mockFetch });

    const regA = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Forecast Org A',
      name: 'Owner A',
      email: 'fc-a@test.local',
      password: 'StrongPassword123!',
    });
    tokenA = regA.body.data.accessToken;

    const regB = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Forecast Org B',
      name: 'Owner B',
      email: 'fc-b@test.local',
      password: 'StrongPassword123!',
    });
    tokenB = regB.body.data.accessToken;

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        sku: 'SKU-FC-1',
        name: 'Forecast Item',
        category: 'hardware',
        unit: 'unit',
        unitCostPaise: 1500,
        reorderPoint: 10,
        safetyStock: 4,
      });
    productId = prod.body.data._id;
  });

  it('calls ML service with internal token and returns forecast + metrics', async () => {
    const res = await request(app)
      .post('/api/v1/forecast/demand')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId, horizonDays: 14 });
    expect(res.status).toBe(200);
    expect(res.body.data.modelVersion).toBe('v20261211');
    expect(res.body.data.isBaseline).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, reqInit] = mockFetch.mock.calls[0];
    expect(reqInit.headers['X-Internal-Token']).toBe('test-ml-internal-token');
  });

  it('returns 404 for cross-org productId without calling ML service', async () => {
    const crossOrg = await request(app)
      .post('/api/v1/forecast/demand')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ productId, horizonDays: 7 });
    expect(crossOrg.status).toBe(404);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('returns 400 on invalid productId or out-of-range horizonDays', async () => {
    const bad = await request(app)
      .post('/api/v1/forecast/demand')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId: 'bad-id', horizonDays: 999 });
    expect(bad.status).toBe(400);
  });

  it('returns 503 when ML service is unreachable', async () => {
    mockFetch.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const res = await request(app)
      .post('/api/v1/forecast/demand')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId, horizonDays: 7 });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('ML_SERVICE_UNAVAILABLE');
  });

  it('returns 502 when ML service responds with non-200 error', async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 500 });
    const res = await request(app)
      .post('/api/v1/forecast/demand')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId, horizonDays: 7 });
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('ML_SERVICE_ERROR');
  });
});

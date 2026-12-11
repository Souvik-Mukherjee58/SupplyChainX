import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';

describe('Forecast Module (1.9)', () => {
  it('calls ML service with internal token, org-scopes productId, and returns forecast + metrics', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        sku: 'SKU-FC-1',
        horizonDays: 7,
        modelName: 'demand_forecast',
        modelVersion: 'v20261211',
        algorithm: 'xgboost',
        metrics: { mae: 12.1, rmse: 18.4, smape: 22.3 },
        totalPredictedQty: 70,
        forecast: [{ date: '2026-12-12', predictedQty: 10, lowerBound: 6, upperBound: 14 }],
        featureContributions: [{ feature: 'lag_7', value: 10, contribution: 2.1 }],
      }),
    });

    const app = createApp({ config: loadConfig(process.env), fetchImpl: mockFetch });

    const regA = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Forecast Org A',
      name: 'Owner A',
      email: 'fc-a@test.local',
      password: 'StrongPassword123!',
    });
    const tokenA = regA.body.data.accessToken;

    const regB = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Forecast Org B',
      name: 'Owner B',
      email: 'fc-b@test.local',
      password: 'StrongPassword123!',
    });
    const tokenB = regB.body.data.accessToken;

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
    const productId = prod.body.data._id;

    // Cross-org productId returns 404 without calling ML service
    const crossOrg = await request(app)
      .post('/api/v1/forecast/demand')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ productId, horizonDays: 7 });
    expect(crossOrg.status).toBe(404);
    expect(mockFetch).not.toHaveBeenCalled();

    const res = await request(app)
      .post('/api/v1/forecast/demand')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ productId, horizonDays: 7 });
    expect(res.status).toBe(200);
    expect(res.body.data.modelVersion).toBe('v20261211');
    expect(res.body.data.algorithm).toBe('xgboost');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, reqInit] = mockFetch.mock.calls[0];
    expect(reqInit.headers['X-Internal-Token']).toBe('test-ml-internal-token');
  });
});

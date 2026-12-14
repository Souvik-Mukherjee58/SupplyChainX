import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { StockMovement } from '../../src/modules/inventory/model.js';
import { runOutboxEventsInline } from '../../src/workflows/outboxRunner.js';

const SCHEMA_PATH = path.resolve(process.cwd(), '..', 'shared', 'ml-contracts.schema.json');

describe('Backend -> ML API Contract Schema Verification (A14)', () => {
  it('sends valid request payloads and validates all 3 ML contract schemas', async () => {
    const raw = await fs.readFile(SCHEMA_PATH, 'utf-8');
    const contracts = JSON.parse(raw).contracts;
    const seenRequests = {};

    const mockFetch = async (url, init) => {
      const body = JSON.parse(init.body);
      if (url.endsWith(contracts.forecast.endpoint)) {
        seenRequests.forecast = body;
        return {
          ok: true,
          json: async () => ({
            sku: body.sku,
            horizonDays: body.horizonDays,
            granularity: 'weekly',
            modelName: 'demand_forecast',
            modelVersion: 'v-contract-1',
            algorithm: 'xgboost',
            isBaseline: false,
            metrics: { wape: 0.44 },
            totalPredictedQty: 22,
            forecast: [{ date: '2026-12-21', predictedQty: 11, lowerBound: 5, upperBound: 18 }],
            featureContributions: [{ feature: 'lag_1w', value: 10, contribution: 2.1 }],
          }),
        };
      }
      if (url.endsWith(contracts.delivery_delay.endpoint)) {
        seenRequests.delivery_delay = body;
        return {
          ok: true,
          json: async () => ({
            delayedProbability: 0.61,
            predictedDelayed: true,
            riskLevel: 'medium',
            modelName: 'delivery_delay',
            modelVersion: 'v-contract-2',
            algorithm: 'xgboost_calibrated',
            isBaseline: false,
            isSyntheticData: true,
            datasetLabel: 'synthetic',
            metrics: { roc_auc: 0.78 },
            featureContributions: [{ feature: 'distance_km', value: 450, contribution: 0.12 }],
          }),
        };
      }
      if (url.endsWith(contracts.inventory_anomaly.endpoint)) {
        seenRequests.inventory_anomaly = body;
        return {
          ok: true,
          json: async () => ({
            isAnomaly: true,
            anomalyScore: 0.45,
            severity: 'warning',
            modelName: 'inventory_anomaly',
            modelVersion: 'v-contract-3',
            algorithm: 'robust_zscore',
            isBaseline: true,
            isSyntheticData: true,
            datasetLabel: 'synthetic',
            metrics: { precision: 1.0 },
            featureContributions: [{ feature: 'qty_to_avg_ratio', value: 5.0, contribution: 3.2 }],
          }),
        };
      }
      return { ok: false, status: 404 };
    };

    const config = loadConfig(process.env);
    const app = createApp({
      config,
      fetchImpl: mockFetch,
      onOutboxEvents: async (events) => {
        await runOutboxEventsInline({ outboxEvents: events, config, fetchImpl: mockFetch });
      },
    });

    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Contract Org',
      name: 'Owner',
      email: 'contract@test.dev',
      password: 'Password123!',
    });
    const token = reg.body.data.accessToken;

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'WH-CTR',
        name: 'Contract WH',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 500,
      });
    const sup = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'SUP-CTR',
        name: 'Contract Sup',
        category: 'parts',
        contact: { name: 'Ana', email: 'ana@ctr.test' },
        leadTimeDays: 5,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sku: 'SKU-CTR',
        name: 'Contract Item',
        category: 'parts',
        unitCostPaise: 500,
        reorderPoint: 10,
        safetyStock: 5,
      });

    // 1. Trigger /forecast/demand
    await request(app)
      .post('/api/v1/forecast/demand')
      .set('Authorization', `Bearer ${token}`)
      .send({ productId: prod.body.data._id, warehouseId: wh.body.data._id, horizonDays: 14 });

    // 2. Trigger inventory anomaly check via movement
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'receipt',
        warehouseId: wh.body.data._id,
        productId: prod.body.data._id,
        quantity: 300,
      });
    expect(await StockMovement.countDocuments({ orgId: reg.body.data.user.orgId })).toBe(1);

    // 3. Trigger delivery-delay via shipment
    const inv = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'pm-ctr@test.dev', role: 'procurement_manager' });
    const acc = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: inv.body.data.inviteToken, name: 'PM', password: 'Password123!' });
    const reqRes = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        warehouseId: wh.body.data._id,
        supplierId: sup.body.data._id,
        items: [{ productId: prod.body.data._id, quantity: 5 }],
        submit: true,
      });
    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/approve`)
      .set('Authorization', `Bearer ${acc.body.data.accessToken}`)
      .send({ version: 1 });
    const poRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/convert-to-po`)
      .set('Authorization', `Bearer ${acc.body.data.accessToken}`)
      .send({
        version: 2,
        supplierId: sup.body.data._id,
        expectedDeliveryDate: new Date(Date.now() + 86400000).toISOString(),
      });
    const shpRes = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', `Bearer ${token}`)
      .send({ purchaseOrderId: poRes.body.data._id, carrierCode: 'SIM-EXPRESS' });
    await request(app)
      .post(`/api/v1/shipments/${shpRes.body.data._id}/predict-delay`)
      .set('Authorization', `Bearer ${token}`)
      .send({ weatherRiskScore: 0.4 });

    for (const key of ['forecast', 'delivery_delay', 'inventory_anomaly']) {
      expect(seenRequests[key]).toBeDefined();
      for (const reqField of contracts[key].requestRequired) {
        expect(seenRequests[key]).toHaveProperty(reqField);
      }
    }
  });
});

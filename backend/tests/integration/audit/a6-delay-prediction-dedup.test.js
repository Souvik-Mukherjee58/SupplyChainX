// Purpose: J3 / audit A6 (open since overnight 2). Asking for a delay prediction again with the same inputs within a day returns the latest prediction instead of writing another log and sending another critical alert; concurrent identical requests produce one prediction; changed inputs predict again.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { PredictionLog } from '../../../src/modules/anomalies/model.js';
import { Notification } from '../../../src/modules/notifications/model.js';
import { PurchaseOrder } from '../../../src/modules/procurement/model.js';

let mlCalls = 0;
const ml = /** @type {any} */ (
  async () => {
    mlCalls += 1;
    return new Response(
      JSON.stringify({
        delayedProbability: 0.81,
        predictedDelayed: true,
        riskLevel: 'high',
        isSyntheticData: true,
        datasetLabel: 'synthetic',
        modelName: 'delivery_delay',
        modelVersion: 'v1',
        algorithm: 'xgboost_calibrated',
        isBaseline: false,
        metrics: {},
        featureContributions: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
);

/** @type {import('express').Express} */
let app;
/** @type {Record<string, string>} */
let auth;
let orgId = '';
let shipmentId = '';

beforeEach(async () => {
  mlCalls = 0;
  app = createApp({
    config: loadConfig({
      ...process.env,
      ML_SERVICE_URL: 'http://ml.test',
      ML_INTERNAL_TOKEN: 'internal-token',
    }),
    fetchImpl: ml,
  });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'A6',
      name: 'Owner',
      email: `a6-${crypto.randomUUID()}@test.dev`,
      password: 'StrongPassword123!',
    });
  auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  orgId = reg.body.data.user.orgId;
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(auth)
    .send({
      code: 'WH-A6',
      name: 'Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 10,
    });
  const sup = await request(app)
    .post('/api/v1/suppliers')
    .set(auth)
    .send({
      code: 'SUP-A6',
      name: 'Sup',
      category: 'parts',
      contact: { name: 'C', email: 'c@sup.test' },
      leadTimeDays: 5,
    });
  const po = await PurchaseOrder.create({
    orgId,
    poNumber: `PO-A6-${crypto.randomUUID().slice(0, 6)}`,
    requisitionId: new mongoose.Types.ObjectId(),
    supplierId: sup.body.data._id,
    warehouseId: wh.body.data._id,
    expectedDeliveryDate: new Date(Date.now() + 5 * 86400000),
    items: [
      {
        productId: new mongoose.Types.ObjectId(),
        sku: 'S',
        name: 'P',
        orderedQty: 5,
        receivedQty: 0,
        unitCostPaise: 100,
        lineTotalPaise: 500,
      },
    ],
    totalAmountPaise: 500,
    status: 'OPEN',
    createdBy: orgId,
    version: 1,
  });
  const shp = await request(app)
    .post('/api/v1/shipments')
    .set(auth)
    .send({ purchaseOrderId: String(po._id) });
  shipmentId = shp.body.data._id;
});

const predict = (/** @type {number} */ weatherRiskScore) =>
  request(app)
    .post(`/api/v1/shipments/${shipmentId}/predict-delay`)
    .set(auth)
    .send({ weatherRiskScore });
const logs = () => PredictionLog.countDocuments({ entityId: shipmentId });
const alerts = () => Notification.countDocuments({ orgId, type: 'shipment_delayed' });

describe('delay prediction de-duplication (A6)', () => {
  it('the same inputs again return the latest prediction: one log, one alert, one ML call', async () => {
    const first = await predict(0.9);
    const again = await predict(0.9);
    expect(first.status).toBe(200);
    expect(again.status).toBe(200);
    expect(again.body.data.predictionLogId).toBe(first.body.data.predictionLogId);
    expect(again.body.data.deduplicated).toBe(true);
    expect(await logs()).toBe(1);
    expect(await alerts()).toBe(1);
    expect(mlCalls).toBe(1);
  });

  it('concurrent identical requests produce one prediction', async () => {
    const results = await Promise.all([predict(0.7), predict(0.7), predict(0.7)]);
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(new Set(results.map((r) => r.body.data.predictionLogId)).size).toBe(1);
    expect(await logs()).toBe(1);
    expect(await alerts()).toBe(1);
  });

  it('changed inputs predict again', async () => {
    await predict(0.2);
    const changed = await predict(0.95);
    expect(changed.body.data.deduplicated).toBe(false);
    expect(await logs()).toBe(2);
  });
});

import { describe, expect, it } from 'vitest';
import { SHIPMENT_ALERT_ROLES } from '@supplychainx/shared/domain';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { AnomalyAlert, PredictionLog } from '../../src/modules/anomalies/model.js';
import { Notification } from '../../src/modules/notifications/model.js';
import { OutboxEvent } from '../../src/queues/models.js';
import { runOutboxEventsInline } from '../../src/workflows/outboxRunner.js';

async function registerOrg(app, email, orgName) {
  const res = await request(app).post('/api/v1/auth/register').send({
    orgName,
    name: 'ML Ops Owner',
    email,
    password: 'Password123!',
  });
  return {
    token: res.body.data.accessToken,
    orgId: res.body.data.user.orgId,
  };
}

describe('ML v2 Delivery Delay Prediction Logging & Workflow C Anomaly Alerts (2.5)', () => {
  it('scores delivery delay via ML contract, logs inputsHash + version + contributions, and records actualOutcome on delivery', async () => {
    const config = loadConfig(process.env);
    let capturedMlPayload = null;

    const mockFetch = async (url, init) => {
      if (url.endsWith('/predict/delivery-delay')) {
        capturedMlPayload = JSON.parse(init.body);
        expect(init.headers['X-Internal-Token']).toBe(config.ML_INTERNAL_TOKEN);
        return {
          ok: true,
          json: async () => ({
            delayedProbability: 0.7842,
            predictedDelayed: true,
            riskLevel: 'high',
            modelName: 'delivery_delay',
            modelVersion: 'v2026-delay-1',
            algorithm: 'xgboost_calibrated',
            isBaseline: false,
            isSyntheticData: true,
            datasetLabel: 'synthetic',
            metrics: { roc_auc: 0.7871, brier_score: 0.1964 },
            featureContributions: [
              { feature: 'weather_risk_score', value: 0.85, contribution: 0.24 },
              { feature: 'distance_km', value: 1800, contribution: 0.16 },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    };

    const app = createApp({ config, fetchImpl: mockFetch });
    /** @type {Array<{ room: string, event: string, payload: any }>} */
    const emitted = [];
    app.locals.io = {
      to: (/** @type {string | string[]} */ room) => ({
        emit: (/** @type {string} */ event, /** @type {any} */ payload) =>
          emitted.push({ room, event, payload }),
      }),
    };
    const orgA = await registerOrg(app, 'ml-delayA@test.dev', 'ML Delay Org A');
    const orgB = await registerOrg(app, 'ml-delayB@test.dev', 'ML Delay Org B');

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        code: 'WH-MLD',
        name: 'ML Dock',
        location: { city: 'Delhi', country: 'IN' },
        capacityUnits: 500,
      });

    const sup = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        code: 'SUP-MLD',
        name: 'North Haulers',
        category: 'freight',
        contact: { name: 'Riya', email: 'riya@haul.test' },
        leadTimeDays: 4,
      });

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        sku: 'SKU-MLD-1',
        name: 'Servo Drive',
        category: 'electronics',
        unitCostPaise: 8500,
        reorderPoint: 5,
        safetyStock: 2,
      });

    const inv = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ email: 'proc-mld@test.dev', role: 'procurement_manager' });

    const acc = await request(app).post('/api/v1/auth/accept-invite').send({
      token: inv.body.data.inviteToken,
      name: 'Approver',
      password: 'Password123!',
    });

    const reqRes = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        warehouseId: wh.body.data._id,
        supplierId: sup.body.data._id,
        items: [{ productId: prod.body.data._id, quantity: 30 }],
        submit: true,
      });

    const appRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/approve`)
      .set('Authorization', `Bearer ${acc.body.data.accessToken}`)
      .send({ version: reqRes.body.data.version });

    const poRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/convert-to-po`)
      .set('Authorization', `Bearer ${acc.body.data.accessToken}`)
      .send({
        version: appRes.body.data.version,
        supplierId: sup.body.data._id,
        expectedDeliveryDate: new Date(Date.now() + 4 * 86400 * 1000).toISOString(),
      });

    const shpRes = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        purchaseOrderId: poRes.body.data._id,
        carrierCode: 'SIM-COASTAL',
        distanceKm: 1800,
      });
    const shipmentId = shpRes.body.data._id;

    // Cross-org 404 on predict-delay
    const crossPredict = await request(app)
      .post(`/api/v1/shipments/${shipmentId}/predict-delay`)
      .set('Authorization', `Bearer ${orgB.token}`)
      .send({ weatherRiskScore: 0.85 });
    expect(crossPredict.status).toBe(404);

    // Org A predicts delay
    const predictRes = await request(app)
      .post(`/api/v1/shipments/${shipmentId}/predict-delay`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ weatherRiskScore: 0.85, isPeakSeason: 1 });

    expect(predictRes.status).toBe(200);
    expect(predictRes.body.data.delayedProbability).toBe(0.7842);
    expect(predictRes.body.data.riskLevel).toBe('high');
    expect(predictRes.body.data.isSyntheticData).toBe(true);
    expect(predictRes.body.data.datasetLabel).toBe('synthetic');
    expect(predictRes.body.data.inputsHash).toMatch(/^[a-f0-9]{64}$/);
    expect(predictRes.body.data.featureContributions).toHaveLength(2);
    expect(capturedMlPayload.distanceKm).toBe(1800);
    // A high-risk prediction notifies in real time, only org A, and since G2 only the rooms of
    // the roles it is addressed to (SHIPMENT_ALERT_ROLES) instead of the whole org.
    const delayEvents = emitted.filter((e) => e.payload?.type === 'shipment_delayed');
    expect(delayEvents.length).toBeGreaterThanOrEqual(1);
    const shipmentRooms = SHIPMENT_ALERT_ROLES.map((r) => `org:${orgA.orgId}:role:${r}`);
    expect(delayEvents.every((e) => JSON.stringify(e.room) === JSON.stringify(shipmentRooms))).toBe(
      true
    );
    expect(delayEvents[0]?.event).toBe('notification:created');

    // Mark shipment delayed & delivered -> PredictionLog gets actualOutcome evaluated!
    await request(app)
      .post(`/api/v1/shipments/${shipmentId}/track`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ action: 'delay', delayHours: 48 });
    await request(app)
      .post(`/api/v1/shipments/${shipmentId}/track`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ action: 'deliver' });

    const logsRes = await request(app)
      .get('/api/v1/anomalies/predictions?modelName=delivery_delay')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(logsRes.status).toBe(200);
    expect(logsRes.body.data).toHaveLength(1);
    expect(logsRes.body.data[0].actualOutcome).toEqual({ delayed: true });
    expect(logsRes.body.data[0].evaluatedAt).toBeTruthy();
  });

  it('triggers Workflow C anomaly detection on extreme stock movement, creates AnomalyAlert & Notification, prevents duplicates, and allows acknowledgement', async () => {
    const config = loadConfig(process.env);
    let capturedAnomalyPayload = null;

    const mockFetch = async (url, init) => {
      if (url.endsWith('/predict/inventory-anomaly')) {
        capturedAnomalyPayload = JSON.parse(init.body);
        const flagged = capturedAnomalyPayload.qtyToAvgRatio >= 5;
        return {
          ok: true,
          json: async () => ({
            isAnomaly: flagged,
            anomalyScore: flagged ? 0.3412 : -0.12,
            severity: flagged ? 'critical' : 'normal',
            modelName: 'inventory_anomaly',
            modelVersion: 'v2026-anom-1',
            algorithm: 'robust_zscore',
            isBaseline: true,
            isSyntheticData: true,
            datasetLabel: 'synthetic',
            metrics: { precision: 1.0, recall: 1.0 },
            featureContributions: [
              {
                feature: 'qty_to_avg_ratio',
                value: capturedAnomalyPayload.qtyToAvgRatio,
                contribution: 14.5,
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404 };
    };

    const app = createApp({
      config,
      fetchImpl: mockFetch,
      onOutboxEvents: async (events) => {
        await runOutboxEventsInline({ outboxEvents: events, config, fetchImpl: mockFetch });
      },
    });
    const orgA = await registerOrg(app, 'anomA@test.dev', 'Anomaly Org A');
    const orgB = await registerOrg(app, 'anomB@test.dev', 'Anomaly Org B');

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        code: 'WH-ANM',
        name: 'Vault Hub',
        location: { city: 'Bengaluru', country: 'IN' },
        capacityUnits: 5000,
      });

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        sku: 'SKU-ANM-1',
        name: 'Optical Transceiver',
        category: 'networking',
        unitCostPaise: 4200,
        reorderPoint: 10,
        safetyStock: 5,
      });

    // Normal baseline movements (~20 units)
    for (let i = 0; i < 3; i += 1) {
      await request(app)
        .post('/api/v1/inventory/movements')
        .set('Authorization', `Bearer ${orgA.token}`)
        .send({
          type: 'receipt',
          warehouseId: wh.body.data._id,
          productId: prod.body.data._id,
          quantity: 20,
        });
    }
    expect(await AnomalyAlert.countDocuments({ orgId: orgA.orgId })).toBe(0);

    // Extreme spike receipt: 900 units (> 40x average)
    const spikeRes = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        type: 'receipt',
        warehouseId: wh.body.data._id,
        productId: prod.body.data._id,
        quantity: 900,
      });
    expect(spikeRes.status).toBe(201);
    expect(capturedAnomalyPayload.absQty).toBe(900);

    const alerts = await AnomalyAlert.find({ orgId: orgA.orgId }).lean();
    expect(alerts).toHaveLength(1);
    expect(alerts[0].severity).toBe('critical');
    expect(alerts[0].isSyntheticData).toBe(true);
    expect(alerts[0].datasetLabel).toBe('synthetic');
    expect(alerts[0].status).toBe('OPEN');

    // Replay same outbox event -> still 1 alert
    const events = await OutboxEvent.find({
      orgId: orgA.orgId,
      eventType: 'inventory.anomaly_check',
    }).lean();
    await runOutboxEventsInline({ outboxEvents: events, config, fetchImpl: mockFetch });
    expect(await AnomalyAlert.countDocuments({ orgId: orgA.orgId })).toBe(1);

    // Notification persisted for inventory_manager
    const notifCount = await Notification.countDocuments({
      orgId: orgA.orgId,
      type: 'anomaly_alert',
    });
    expect(notifCount).toBe(1);

    // Cross-org 404
    const crossGet = await request(app)
      .get(`/api/v1/anomalies/${alerts[0]._id}`)
      .set('Authorization', `Bearer ${orgB.token}`);
    expect(crossGet.status).toBe(404);

    // Acknowledge anomaly alert
    const ackRes = await request(app)
      .post(`/api/v1/anomalies/${alerts[0]._id}/acknowledge`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ notes: 'Verified bulk seasonal container arrival' });
    expect(ackRes.status).toBe(200);
    expect(ackRes.body.data.status).toBe('ACKNOWLEDGED');

    expect(
      await PredictionLog.countDocuments({ orgId: orgA.orgId, modelName: 'inventory_anomaly' })
    ).toBe(4);
  });
});

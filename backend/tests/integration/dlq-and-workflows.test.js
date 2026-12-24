import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { DeadLetterRecord, OutboxEvent } from '../../src/queues/models.js';
import { Requisition } from '../../src/modules/procurement/model.js';
import { Notification } from '../../src/modules/notifications/model.js';
import { dispatchOutboxEvents } from '../../src/queues/outboxDispatcher.js';
import { runOutboxEventsInline } from '../../src/workflows/outboxRunner.js';
import {
  CARRIER_CODES,
  createCarrierAdapter,
  PriorityAirCarrierAdapter,
  SimulatedCarrierAdapter,
} from '../../src/modules/shipments/carrierAdapter.js';

async function bootstrapOrg(app, email, orgName) {
  const res = await request(app).post('/api/v1/auth/register').send({
    orgName,
    name: 'Ops Owner',
    email,
    password: 'Password123!',
  });
  return { token: res.body.data.accessToken, orgId: res.body.data.user.orgId };
}

describe('DLQ Replay (A1), Outbox Crash Recovery (A2), Workflow B Delay Alert (A4) & Carrier Adapters (A7)', () => {
  it('supports DLQ inspection and replay with cross-org 404 isolation', async () => {
    const config = loadConfig(process.env);
    const mockFetch = async () => ({
      ok: true,
      json: async () => ({ totalPredictedQty: 30, algorithm: 'xgboost', modelVersion: 'v1' }),
    });
    const app = createApp({ config, fetchImpl: mockFetch });

    const orgA = await bootstrapOrg(app, 'dlqA@test.dev', 'DLQ Org A');
    const orgB = await bootstrapOrg(app, 'dlqB@test.dev', 'DLQ Org B');

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        code: 'WH-DLQ',
        name: 'DLQ Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 500,
      });

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        sku: 'SKU-DLQ-1',
        name: 'Pump Seal',
        category: 'parts',
        unitCostPaise: 900,
        reorderPoint: 10,
        safetyStock: 4,
      });

    const dlq = await DeadLetterRecord.create({
      orgId: orgA.orgId,
      queueName: 'supplychainx-workflows',
      jobName: 'inventory.low_stock',
      jobId: 'dlq-job-replay-1',
      idempotencyKey: `dlq-replay-${Date.now()}`,
      payload: {
        payload: {
          orgId: orgA.orgId,
          productId: prod.body.data._id,
          warehouseId: wh.body.data._id,
          balanceAfter: 3,
        },
      },
      attemptsMade: 3,
      errorMessage: 'Transient ML failure',
    });

    const listA = await request(app)
      .get('/api/v1/dlq')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(listA.status).toBe(200);
    expect(listA.body.data).toHaveLength(1);

    // Cross-org 404 on inspect & replay
    const crossGet = await request(app)
      .get(`/api/v1/dlq/${dlq._id}`)
      .set('Authorization', `Bearer ${orgB.token}`);
    expect(crossGet.status).toBe(404);

    const crossReplay = await request(app)
      .post(`/api/v1/dlq/${dlq._id}/replay`)
      .set('Authorization', `Bearer ${orgB.token}`);
    expect(crossReplay.status).toBe(404);

    // Replay succeeds cleanly and creates DRAFT auto_reorder requisition
    const replayRes = await request(app)
      .post(`/api/v1/dlq/${dlq._id}/replay`)
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.data.record.status).toBe('REPLAYED');
    expect(await Requisition.countDocuments({ orgId: orgA.orgId, source: 'auto_reorder' })).toBe(1);

    // Second replay blocked with 409 ALREADY_REPLAYED
    const doubleReplay = await request(app)
      .post(`/api/v1/dlq/${dlq._id}/replay`)
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(doubleReplay.status).toBe(409);
  });

  it('recovers cleanly from crash between outbox commit and BullMQ publish so event delivers once (A2)', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config });
    const { token, orgId } = await bootstrapOrg(app, 'outbox-crash@test.dev', 'Outbox Crash Org');

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'WH-OCR',
        name: 'Relay WH',
        location: { city: 'Delhi', country: 'IN' },
        capacityUnits: 500,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sku: 'SKU-OCR-1',
        name: 'Valve Seal',
        category: 'parts',
        unitCostPaise: 500,
        reorderPoint: 10,
        safetyStock: 5,
      });

    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'receipt',
        warehouseId: wh.body.data._id,
        productId: prod.body.data._id,
        quantity: 12,
      });
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'issue',
        warehouseId: wh.body.data._id,
        productId: prod.body.data._id,
        quantity: 5,
      });

    // Crash during initial publish attempt: event stays PENDING cleanly
    const crashingQueue = {
      add: async () => {
        throw new Error('ECONNRESET mid-publish');
      },
    };
    const firstAttempt = await dispatchOutboxEvents({ queue: crashingQueue });
    expect(firstAttempt).toBe(0);
    expect(
      await OutboxEvent.countDocuments({
        orgId,
        eventType: 'inventory.low_stock',
        status: 'PENDING',
      })
    ).toBe(1);

    // Relay restarts and dispatches successfully, then idempotent consumer executes once
    const dispatched = [];
    const recoveredQueue = {
      add: async (name, data) => {
        dispatched.push({ name, data });
        return { id: data.eventKey };
      },
    };
    // All three events share one stock position, so the relay releases them one at a time
    // (ADR-029). Drain it the way the worker does: complete each dispatched event, poll again.
    let polls = 0;
    while (polls < 10) {
      polls += 1;
      const before = dispatched.length;
      await dispatchOutboxEvents({ queue: recoveredQueue });
      if (dispatched.length === before) break;
      for (const d of dispatched.slice(before)) {
        await OutboxEvent.updateOne(
          { _id: d.data.outboxEventId },
          { $set: { status: 'COMPLETED' } }
        );
      }
    }
    expect(dispatched).toHaveLength(3);
    // Within each aggregate (one stream per kind of work per stock position, ADR-029), events
    // are dispatched in creation order. Different streams do not wait on each other.
    const created = await OutboxEvent.find({ orgId }).sort({ createdAt: 1, _id: 1 }).lean();
    const dispatchedIds = dispatched.map((d) => d.data.outboxEventId);
    expect([...dispatchedIds].sort()).toEqual(created.map((e) => String(e._id)).sort());
    for (const key of new Set(created.map((e) => e.aggregateKey))) {
      const inCreationOrder = created
        .filter((e) => e.aggregateKey === key)
        .map((e) => String(e._id));
      expect(dispatchedIds.filter((id) => inCreationOrder.includes(id))).toEqual(inCreationOrder);
    }
    expect(dispatched.filter((d) => d.name === 'inventory.low_stock')).toHaveLength(1);

    const lowStockEvents = await OutboxEvent.find({
      orgId,
      eventType: 'inventory.low_stock',
    }).lean();
    await runOutboxEventsInline({
      outboxEvents: lowStockEvents,
      config,
      fetchImpl: async () => ({ ok: false }),
    });
    await runOutboxEventsInline({
      outboxEvents: lowStockEvents,
      config,
      fetchImpl: async () => ({ ok: false }),
    });

    expect(await Requisition.countDocuments({ orgId, source: 'auto_reorder' })).toBe(1);
  });

  it('satisfies CarrierAdapterInterface contract across both simulated adapters and supports Shipment CRUD + Workflow B delay alerts', async () => {
    // Contract test proving multiple fake adapters implement CarrierAdapterInterface identically
    for (const code of CARRIER_CODES) {
      const adapter = createCarrierAdapter(code);
      const init = adapter.createTracking({
        orgId: 'org-1',
        poNumber: 'PO-1',
        origin: 'Mumbai',
        destination: 'Delhi',
        expectedDeliveryDate: new Date(Date.now() + 3 * 86400 * 1000),
        simulatedDelayHours: 0,
      });
      expect(init.simulated).toBe(true);
      expect(init.carrierCode).toBe(code);
      expect(init.trackingNumber).toBeTruthy();

      const delayed = adapter.fetchTrackingUpdate(
        {
          expectedDeliveryDate: new Date(Date.now() + 86400 * 1000),
          eta: new Date(Date.now() + 86400 * 1000),
          status: 'LABEL_CREATED',
          carrierCode: code,
          destination: 'Delhi',
        },
        { action: 'delay', delayHours: 36 }
      );
      expect(delayed.delayed).toBe(true);
      expect(delayed.status).toBe('DELAYED');
    }
    expect(createCarrierAdapter('SIM-EXPRESS')).toBeInstanceOf(SimulatedCarrierAdapter);
    expect(createCarrierAdapter('SIM-BACKUP-AIR')).toBeInstanceOf(PriorityAirCarrierAdapter);

    // Workflow B: predicted delayed -> risk alert + affected POs listed + CRUD PATCH/DELETE
    const config = loadConfig(process.env);
    const mockFetch = async (url) => {
      if (url.endsWith('/predict/delivery-delay')) {
        return {
          ok: true,
          json: async () => ({
            delayedProbability: 0.88,
            predictedDelayed: true,
            riskLevel: 'high',
            modelName: 'delivery_delay',
            modelVersion: 'v2-test',
            algorithm: 'xgboost_calibrated',
            isBaseline: false,
            isSyntheticData: true,
            datasetLabel: 'synthetic',
            metrics: { roc_auc: 0.79 },
            featureContributions: [{ feature: 'distance_km', value: 1900, contribution: 0.22 }],
          }),
        };
      }
      return { ok: false, status: 404 };
    };

    const app = createApp({ config, fetchImpl: mockFetch });
    const { token, orgId } = await bootstrapOrg(app, 'wfb@test.dev', 'Workflow B Org');

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'WH-WFB',
        name: 'Port B',
        location: { city: 'Kochi', country: 'IN' },
        capacityUnits: 100,
      });
    const sup = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'SUP-WFB',
        name: 'Sea Freight',
        category: 'logistics',
        contact: { name: 'K', email: 'k@sea.test' },
        leadTimeDays: 6,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sku: 'SKU-WFB',
        name: 'Gasket',
        category: 'parts',
        unitCostPaise: 500,
        reorderPoint: 5,
        safetyStock: 2,
      });
    const inv = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'pm-wfb@test.dev', role: 'procurement_manager' });
    const acc = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: inv.body.data.inviteToken, name: 'PM', password: 'Password123!' });

    const reqRes = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        warehouseId: wh.body.data._id,
        supplierId: sup.body.data._id,
        items: [{ productId: prod.body.data._id, quantity: 10 }],
        submit: true,
      });
    const appRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/approve`)
      .set('Authorization', `Bearer ${acc.body.data.accessToken}`)
      .send({ version: 1 });
    const poRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/convert-to-po`)
      .set('Authorization', `Bearer ${acc.body.data.accessToken}`)
      .send({
        version: appRes.body.data.version,
        supplierId: sup.body.data._id,
        expectedDeliveryDate: new Date(Date.now() + 5 * 86400 * 1000).toISOString(),
      });

    const shpRes = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        purchaseOrderId: poRes.body.data._id,
        carrierCode: 'SIM-BACKUP-AIR',
        distanceKm: 1900,
      });
    expect(shpRes.status).toBe(201);
    expect(shpRes.body.data.trackingNumber).toMatch(/^AIR-/);

    const predRes = await request(app)
      .post(`/api/v1/shipments/${shpRes.body.data._id}/predict-delay`)
      .set('Authorization', `Bearer ${token}`)
      .send({ weatherRiskScore: 0.8 });
    expect(predRes.status).toBe(200);
    expect(predRes.body.data.affectedPos[0].poNumber).toBe(poRes.body.data.poNumber);

    const delayNotifs = await Notification.find({ orgId, type: 'shipment_delayed' }).lean();
    expect(delayNotifs.length).toBeGreaterThanOrEqual(1);
    expect(delayNotifs[0].metadata.affectedPos[0].poNumber).toBe(poRes.body.data.poNumber);

    // PATCH + DELETE CRUD. H3: PATCH carries the shipment's current version.
    const current = await request(app)
      .get(`/api/v1/shipments/${shpRes.body.data._id}`)
      .set('Authorization', `Bearer ${token}`);
    const patchRes = await request(app)
      .patch(`/api/v1/shipments/${shpRes.body.data._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ distanceKm: 2050, version: current.body.data.version });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.distanceKm).toBe(2050);

    const delRes = await request(app)
      .delete(`/api/v1/shipments/${shpRes.body.data._id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.data.deleted).toBe(true);
  });
});

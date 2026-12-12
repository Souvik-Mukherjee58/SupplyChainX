import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { notificationService } from '../../src/modules/notifications/service.js';
import { DeadLetterRecord, OutboxEvent } from '../../src/queues/models.js';

describe('F6 Meaningful Service Behavior & Error-Path Coverage', () => {
  it('notifications: createAndDispatch with emitFn, markRead, markAllRead, and cross-org 404', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config });

    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Notif Cov Org',
      name: 'Owner',
      email: 'notifcov@f6.test',
      password: 'StrongPassword123!',
    });
    const tok = reg.body.data.accessToken;
    const orgId = reg.body.data.user.orgId;

    const emitFn = vi.fn().mockResolvedValue(undefined);
    const created1 = await notificationService.createAndDispatch(
      {
        orgId,
        type: 'low_stock_reorder',
        severity: 'warning',
        title: 'Low SKU A',
        message: 'Below reorder point',
        recipientRoles: ['owner'],
        entityType: 'product',
        entityId: new mongoose.Types.ObjectId(),
      },
      { emitFn }
    );
    await notificationService.createAndDispatch({
      orgId,
      type: 'anomaly_alert',
      title: 'Spike SKU B',
      message: 'Unusual receipt',
      recipientRoles: ['owner'],
    });
    expect(emitFn).toHaveBeenCalledTimes(1);

    const unreadOnly = await request(app)
      .get('/api/v1/notifications?unreadOnly=true&type=low_stock_reorder')
      .set('Authorization', `Bearer ${tok}`);
    expect(unreadOnly.status).toBe(200);
    expect(unreadOnly.body.data.notifications).toHaveLength(1);
    expect(unreadOnly.body.data.unreadCount).toBe(2);

    const markMissing = await request(app)
      .patch(`/api/v1/notifications/${new mongoose.Types.ObjectId()}/read`)
      .set('Authorization', `Bearer ${tok}`);
    expect(markMissing.status).toBe(404);

    const markOne = await request(app)
      .patch(`/api/v1/notifications/${created1._id}/read`)
      .set('Authorization', `Bearer ${tok}`);
    expect(markOne.status).toBe(200);

    const markAll = await request(app)
      .post('/api/v1/notifications/read-all')
      .set('Authorization', `Bearer ${tok}`);
    expect(markAll.status).toBe(200);
    expect(markAll.body.data.modifiedCount).toBe(1);
  });

  it('dlq: getById 404, replay inventory.anomaly_check + OutboxEvent COMPLETED, and 409 on double replay', async () => {
    const mlFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        isAnomaly: false,
        anomalyScore: -0.2,
        severity: 'normal',
        modelName: 'inventory_anomaly',
        modelVersion: 'v1',
        algorithm: 'isolation_forest',
        isBaseline: false,
        isSyntheticData: true,
        datasetLabel: 'synthetic',
        metrics: { f1: 0.71, pr_auc: 0.83 },
        featureContributions: [],
      }),
    });

    const config = loadConfig(process.env);
    const app = createApp({ config, fetchImpl: mlFetch });

    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'DLQ Cov Org',
      name: 'Owner',
      email: 'dlqcov@f6.test',
      password: 'StrongPassword123!',
    });
    const tok = reg.body.data.accessToken;
    const orgId = new mongoose.Types.ObjectId(reg.body.data.user.orgId);

    const missingGet = await request(app)
      .get(`/api/v1/dlq/${new mongoose.Types.ObjectId()}`)
      .set('Authorization', `Bearer ${tok}`);
    expect(missingGet.status).toBe(404);

    const missingReplay = await request(app)
      .post(`/api/v1/dlq/${new mongoose.Types.ObjectId()}/replay`)
      .set('Authorization', `Bearer ${tok}`);
    expect(missingReplay.status).toBe(404);

    const outbox = await OutboxEvent.create({
      orgId,
      eventType: 'inventory.anomaly_check',
      eventKey: `dlq-anom-${Date.now()}`,
      payload: { orgId: orgId.toString(), absQty: 25 },
      status: 'DEAD_LETTER',
    });
    const dlq = await DeadLetterRecord.create({
      orgId,
      queueName: 'supplychainx-workflows',
      jobName: 'inventory.anomaly_check',
      jobId: 'job-anom-dlq-1',
      idempotencyKey: outbox.eventKey,
      payload: {
        outboxEventId: outbox._id.toString(),
        payload: {
          orgId: orgId.toString(),
          productId: new mongoose.Types.ObjectId().toString(),
          warehouseId: new mongoose.Types.ObjectId().toString(),
          absQty: 25,
        },
      },
      attemptsMade: 3,
      errorMessage: 'ML unreachable',
      status: 'PENDING',
    });

    const single = await request(app)
      .get(`/api/v1/dlq/${dlq._id}`)
      .set('Authorization', `Bearer ${tok}`);
    expect(single.status).toBe(200);

    const replayed = await request(app)
      .post(`/api/v1/dlq/${dlq._id}/replay`)
      .set('Authorization', `Bearer ${tok}`);
    expect(replayed.status).toBe(200);
    expect(replayed.body.data.record.status).toBe('REPLAYED');

    const refreshedOutbox = await OutboxEvent.findById(outbox._id).lean();
    expect(refreshedOutbox.status).toBe('COMPLETED');

    const doubleReplay = await request(app)
      .post(`/api/v1/dlq/${dlq._id}/replay`)
      .set('Authorization', `Bearer ${tok}`);
    expect(doubleReplay.status).toBe(409);
  });

  it('products & shipments & procurement: missing refs 404, optimistic concurrency 409, and terminal transition guards', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config });

    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Edge Cov Org',
      name: 'Owner',
      email: 'edgecov@f6.test',
      password: 'StrongPassword123!',
    });
    const tok = reg.body.data.accessToken;

    const fakeId = new mongoose.Types.ObjectId().toString();
    expect(
      (await request(app).get(`/api/v1/products/${fakeId}`).set('Authorization', `Bearer ${tok}`))
        .status
    ).toBe(404);
    expect(
      (
        await request(app).post('/api/v1/products').set('Authorization', `Bearer ${tok}`).send({
          sku: 'SKU-BADSUP',
          name: 'NoSup',
          category: 'parts',
          unitCostPaise: 500,
          preferredSupplierId: fakeId,
        })
      ).status
    ).toBe(404);

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${tok}`)
      .send({ sku: 'SKU-F6-1', name: 'F6 Item', category: 'parts', unitCostPaise: 500 });
    expect(
      (
        await request(app)
          .patch(`/api/v1/products/${prod.body.data._id}`)
          .set('Authorization', `Bearer ${tok}`)
          .send({ preferredSupplierId: fakeId })
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/v1/products/${fakeId}`)
          .set('Authorization', `Bearer ${tok}`)
          .send({ name: 'Ghost' })
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/api/v1/products/${fakeId}`)
          .set('Authorization', `Bearer ${tok}`)
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/api/v1/products/${prod.body.data._id}`)
          .set('Authorization', `Bearer ${tok}`)
      ).status
    ).toBe(200);

    // Setup PO + Shipment lifecycle guards (missing shipment 404, stale version 409, tracking after DELIVERED 409)
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        code: 'WH-F6',
        name: 'F6 Hub',
        location: { city: 'Delhi', country: 'IN' },
        capacityUnits: 500,
      });
    const sup = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        code: 'SUP-F6',
        name: 'F6 Sup',
        category: 'parts',
        contact: { name: 'A', email: 'a@f6.test' },
      });
    const p2 = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${tok}`)
      .send({ sku: 'SKU-F6-2', name: 'Valve', category: 'parts', unitCostPaise: 700 });

    const inv = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${tok}`)
      .send({ email: 'pm-f6@f6.test', role: 'procurement_manager' });
    const pm = await request(app).post('/api/v1/auth/accept-invite').send({
      token: inv.body.data.inviteToken,
      name: 'PM F6',
      password: 'StrongPassword123!',
    });
    const pmTok = pm.body.data.accessToken;

    const reqRes = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        warehouseId: wh.body.data._id,
        supplierId: sup.body.data._id,
        submit: true,
        items: [{ productId: p2.body.data._id, quantity: 10, unitCostPaise: 700 }],
      });
    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/approve`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({ version: 1 });
    const poRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/convert-to-po`)
      .set('Authorization', `Bearer ${pmTok}`)
      .send({
        version: 2,
        supplierId: sup.body.data._id,
        expectedDeliveryDate: new Date(Date.now() + 86400000 * 5).toISOString(),
      });

    // Cannot close OPEN PO -> 409, wrong version -> 409, missing PO -> 404
    expect(
      (
        await request(app)
          .post(`/api/v1/procurement/purchase-orders/${poRes.body.data._id}/close`)
          .set('Authorization', `Bearer ${pmTok}`)
          .send({ version: 1 })
      ).status
    ).toBe(409);
    expect(
      (
        await request(app)
          .post(`/api/v1/procurement/purchase-orders/${poRes.body.data._id}/close`)
          .set('Authorization', `Bearer ${pmTok}`)
          .send({ version: 99 })
      ).status
    ).toBe(409);
    expect(
      (
        await request(app)
          .post(`/api/v1/procurement/purchase-orders/${fakeId}/close`)
          .set('Authorization', `Bearer ${pmTok}`)
          .send({ version: 1 })
      ).status
    ).toBe(404);

    // Shipments missing 404, second adapter, version conflict 409, DELIVERED track 409, remove
    expect(
      (await request(app).get(`/api/v1/shipments/${fakeId}`).set('Authorization', `Bearer ${tok}`))
        .status
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/v1/shipments/${fakeId}`)
          .set('Authorization', `Bearer ${tok}`)
          .send({ destination: 'Nowhere', version: 1 })
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/api/v1/shipments/${fakeId}`)
          .set('Authorization', `Bearer ${tok}`)
      ).status
    ).toBe(404);

    const shp = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        purchaseOrderId: poRes.body.data._id,
        carrierCode: 'SIM-BACKUP-AIR',
        distanceKm: 900,
      });
    expect(shp.status).toBe(201);

    const updOk = await request(app)
      .patch(`/api/v1/shipments/${shp.body.data._id}`)
      .set('Authorization', `Bearer ${tok}`)
      .send({ destination: 'Hyderabad', version: 1 });
    expect(updOk.status).toBe(200);

    const updStale = await request(app)
      .patch(`/api/v1/shipments/${shp.body.data._id}`)
      .set('Authorization', `Bearer ${tok}`)
      .send({ destination: 'Mumbai', version: 1 });
    expect(updStale.status).toBe(409);

    const deliv = await request(app)
      .post(`/api/v1/shipments/${shp.body.data._id}/track`)
      .set('Authorization', `Bearer ${tok}`)
      .send({ action: 'deliver' });
    expect(deliv.status).toBe(200);

    const postDelivTrack = await request(app)
      .post(`/api/v1/shipments/${shp.body.data._id}/track`)
      .set('Authorization', `Bearer ${tok}`)
      .send({ action: 'advance' });
    expect(postDelivTrack.status).toBe(409);

    const delShp = await request(app)
      .delete(`/api/v1/shipments/${shp.body.data._id}`)
      .set('Authorization', `Bearer ${tok}`);
    expect(delShp.status).toBe(200);
  });
});

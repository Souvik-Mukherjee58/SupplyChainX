import http from 'node:http';
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { OutboxEvent } from '../../src/queues/models.js';
import { PurchaseOrder, Requisition } from '../../src/modules/procurement/model.js';
import { Notification } from '../../src/modules/notifications/model.js';
import { Supplier } from '../../src/modules/suppliers/model.js';
import { attachSocketServer } from '../../src/realtime/socket.js';
import { runOutboxEventsInline } from '../../src/workflows/outboxRunner.js';

async function registerOrgAndToken(app, email, orgName) {
  const res = await request(app).post('/api/v1/auth/register').send({
    orgName,
    name: 'Manager User',
    email,
    password: 'Password123!',
  });
  expect(res.status).toBe(201);
  return {
    token: res.body.data.accessToken,
    orgId: res.body.data.user.orgId,
    userId: res.body.data.user.id,
  };
}

function connectSocket(url, token, authExtra = {}) {
  return new Promise((resolve, reject) => {
    const client = ioClient(url, {
      auth: { token, ...authExtra },
      transports: ['websocket'],
      reconnection: false,
    });
    client.once('connect', () => resolve(client));
    client.once('connect_error', (err) => {
      client.disconnect();
      reject(err);
    });
  });
}

describe('Workflow A (Outbox Reorder), Notifications & Socket.IO Scoped Rooms (2.2 & 2.3)', () => {
  it('writes OutboxEvent atomically on low-stock drop and rolls it back if movement fails', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config });
    const { token, orgId } = await registerOrgAndToken(app, 'outbox1@test.dev', 'Outbox Org 1');

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'WH-OB1',
        name: 'Outbox WH',
        location: { city: 'Delhi', country: 'IN' },
        capacityUnits: 500,
      });

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sku: 'SKU-OB-1',
        name: 'Motor Coil',
        category: 'electrical',
        unitCostPaise: 5000,
        reorderPoint: 10,
        safetyStock: 5,
      });

    const warehouseId = wh.body.data._id;
    const productId = prod.body.data._id;

    // Failed issue (>0 missing stock) must NOT create any OutboxEvent
    const badIssue = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'issue', warehouseId, productId, quantity: 5 });
    expect(badIssue.status).toBe(400);
    expect(await OutboxEvent.countDocuments({ orgId })).toBe(0);

    // Receipt 15 -> Issue 8 => balanceAfter 7 <= reorderPoint 10 -> 1 OutboxEvent created
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'receipt', warehouseId, productId, quantity: 15, unitCostPaise: 5000 });

    const issue = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'issue', warehouseId, productId, quantity: 8 });
    expect(issue.status).toBe(201);

    const events = await OutboxEvent.find({ orgId, eventType: 'inventory.low_stock' }).lean();
    expect(events).toHaveLength(1);
    expect(events[0].payload.balanceAfter).toBe(7);
    expect(events[0].status).toBe('PENDING');
  });

  it('computes suggested qty up to the lead-time demand quantile, ranks suppliers by on-time rate, creates DRAFT requisition, and deduplicates duplicate events', async () => {
    const config = loadConfig(process.env);
    let io = null;
    const mockFetch = async () => ({
      ok: true,
      json: async () => ({
        totalPredictedQty: 25,
        algorithm: 'xgboost',
        modelVersion: 'v1-test',
        // H1: the reorder orders up to this quantile (mean 25 plus a safety margin of 6).
        leadTimeDemand: {
          serviceLevel: 0.95,
          protectionDays: 14,
          mean: 25,
          quantile: 31,
          method: 'normal',
        },
      }),
    });

    const app = createApp({
      config,
      onOutboxEvents: async (events) => {
        await runOutboxEventsInline({ outboxEvents: events, config, fetchImpl: mockFetch, io });
      },
    });
    const { token, orgId } = await registerOrgAndToken(app, 'wf-a@test.dev', 'Workflow A Org');

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'WH-WFA',
        name: 'Main Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 1000,
      });

    // Two suppliers with different on-time rates
    const lowRateSup = await Supplier.create({
      orgId,
      code: 'SUP-SLOW',
      name: 'Slow Freight Ltd',
      category: 'hardware',
      contact: { name: 'Bob', email: 'slow@sup.test' },
      leadTimeDays: 10,
      totalDeliveries: 10,
      onTimeDeliveries: 5, // 50%
    });
    const highRateSup = await Supplier.create({
      orgId,
      code: 'SUP-FAST',
      name: 'Reliable Express Co',
      category: 'hardware',
      contact: { name: 'Alice', email: 'fast@sup.test' },
      leadTimeDays: 5,
      totalDeliveries: 20,
      onTimeDeliveries: 19, // 95%
    });

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sku: 'SKU-WFA-1',
        name: 'Titanium Bolt',
        category: 'hardware',
        unitCostPaise: 1200,
        reorderPoint: 10,
        safetyStock: 6,
      });

    const warehouseId = wh.body.data._id;
    const productId = prod.body.data._id;
    // Since F4 an auto-reorder ranks only suppliers linked to the product: both have supplied it.
    for (const sup of [lowRateSup, highRateSup]) {
      await PurchaseOrder.create({
        orgId,
        poNumber: `PO-PAST-${sup.code}`,
        requisitionId: new mongoose.Types.ObjectId(),
        supplierId: sup._id,
        warehouseId,
        expectedDeliveryDate: new Date(),
        items: [
          {
            productId,
            sku: 'SKU-WFA-1',
            name: 'Titanium Bolt',
            orderedQty: 1,
            receivedQty: 1,
            unitCostPaise: 1200,
            lineTotalPaise: 1200,
          },
        ],
        totalAmountPaise: 1200,
        status: 'CLOSED',
        createdBy: orgId,
        version: 1,
      });
    }

    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'receipt', warehouseId, productId, quantity: 15, unitCostPaise: 1200 });

    // Cross reorder point: 15 - 8 = 7 <= 10
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'issue', warehouseId, productId, quantity: 8 });

    // Suggested qty = reorder level 31 - 7 on hand = 24; NEVER auto-approved (DRAFT)
    const reqsAfterFirst = await Requisition.find({ orgId, source: 'auto_reorder' }).lean();
    expect(reqsAfterFirst).toHaveLength(1);
    const autoReq = reqsAfterFirst[0];
    expect(autoReq.status).toBe('DRAFT');
    expect(autoReq.supplierId.toString()).toBe(highRateSup._id.toString());
    expect(autoReq.supplierId.toString()).not.toBe(lowRateSup._id.toString());
    expect(autoReq.items[0].quantity).toBe(24);
    expect(autoReq.notes).toContain('Suggested qty');
    expect(autoReq.notes).toContain('Reliable Express Co');

    // Duplicate event 1: second low-stock issue (7 - 2 = 5 <= 10)
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'issue', warehouseId, productId, quantity: 2 });

    // Duplicate event 2: replay same outbox event directly
    const allOutbox = await OutboxEvent.find({ orgId }).lean();
    await runOutboxEventsInline({ outboxEvents: allOutbox, config, fetchImpl: mockFetch, io });

    // Still strictly 1 draft requisition
    expect(await Requisition.countDocuments({ orgId, source: 'auto_reorder' })).toBe(1);

    // A human submits the auto_reorder draft; a different human approves it (separation of duties:
    // the submitter may not approve their own submission).
    const submitRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${autoReq._id}/submit`)
      .set('Authorization', `Bearer ${token}`)
      .send({ version: autoReq.version });
    expect(submitRes.status).toBe(200);

    const bySubmitter = await request(app)
      .post(`/api/v1/procurement/requisitions/${autoReq._id}/approve`)
      .set('Authorization', `Bearer ${token}`)
      .send({ version: submitRes.body.data.version });
    expect(bySubmitter.status).toBe(403);

    const invite = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'wf-a-approver@test.dev', role: 'procurement_manager' });
    const approver = await request(app).post('/api/v1/auth/accept-invite').send({
      token: invite.body.data.inviteToken,
      name: 'Approver',
      password: 'StrongPassword123!',
    });
    const approveRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${autoReq._id}/approve`)
      .set('Authorization', `Bearer ${approver.body.data.accessToken}`)
      .send({ version: submitRes.body.data.version });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe('APPROVED');
  });

  it('authenticates Socket.IO via JWT, scopes broadcasts strictly to org rooms, supports reconnect sync and REST notifications', async () => {
    const config = loadConfig(process.env);
    let io = null;
    const app = createApp({
      config,
      onOutboxEvents: async (events) => {
        await runOutboxEventsInline({
          outboxEvents: events,
          config,
          fetchImpl: async () => ({ ok: false }),
          io,
        });
      },
    });
    const server = http.createServer(app);
    io = attachSocketServer(server, config);

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const socketUrl = `http://127.0.0.1:${port}`;

    try {
      // Unauthenticated & invalid JWT sockets rejected
      await expect(connectSocket(socketUrl, '')).rejects.toThrow();
      await expect(connectSocket(socketUrl, 'bad.jwt.token')).rejects.toThrow();

      const orgA = await registerOrgAndToken(app, 'sockA@test.dev', 'Socket Org A');
      const orgB = await registerOrgAndToken(app, 'sockB@test.dev', 'Socket Org B');

      const clientA = await connectSocket(socketUrl, orgA.token);
      const clientB = await connectSocket(socketUrl, orgB.token);

      const receivedA = [];
      const receivedB = [];
      clientA.on('notification:created', (n) => receivedA.push(n));
      clientB.on('notification:created', (n) => receivedB.push(n));

      const beforeTrigger = new Date().toISOString();

      // Trigger Workflow A notification in Org A
      const wh = await request(app)
        .post('/api/v1/warehouses')
        .set('Authorization', `Bearer ${orgA.token}`)
        .send({
          code: 'WH-SCK',
          name: 'Socket Hub',
          location: { city: 'Chennai', country: 'IN' },
          capacityUnits: 100,
        });
      const prod = await request(app)
        .post('/api/v1/products')
        .set('Authorization', `Bearer ${orgA.token}`)
        .send({
          sku: 'SKU-SCK-1',
          name: 'Sensor Pack',
          category: 'electronics',
          unitCostPaise: 2500,
          reorderPoint: 10,
          safetyStock: 4,
        });
      await request(app)
        .post('/api/v1/inventory/movements')
        .set('Authorization', `Bearer ${orgA.token}`)
        .send({
          type: 'receipt',
          warehouseId: wh.body.data._id,
          productId: prod.body.data._id,
          quantity: 12,
        });
      await request(app)
        .post('/api/v1/inventory/movements')
        .set('Authorization', `Bearer ${orgA.token}`)
        .send({
          type: 'issue',
          warehouseId: wh.body.data._id,
          productId: prod.body.data._id,
          quantity: 5,
        });

      await new Promise((r) => setTimeout(r, 250));

      // Org A receives the real-time notification; Org B stays isolated
      expect(receivedA).toHaveLength(1);
      expect(receivedA[0].type).toBe('low_stock_reorder');
      expect(receivedB).toHaveLength(0);

      // Reconnect catchup test
      const synced = await new Promise((resolve) => {
        clientA.emit('notifications:sync', { since: beforeTrigger }, (ack) => resolve(ack));
      });
      expect(synced.success).toBe(true);
      expect(synced.count).toBe(1);

      // REST API list, cross-org 404, and mark read
      const listA = await request(app)
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${orgA.token}`);
      expect(listA.status).toBe(200);
      expect(listA.body.data.notifications).toHaveLength(1);
      expect(listA.body.data.unreadCount).toBe(1);

      const notifId = listA.body.data.notifications[0]._id;
      const crossOrgRead = await request(app)
        .patch(`/api/v1/notifications/${notifId}/read`)
        .set('Authorization', `Bearer ${orgB.token}`);
      expect(crossOrgRead.status).toBe(404);

      const markReadA = await request(app)
        .patch(`/api/v1/notifications/${notifId}/read`)
        .set('Authorization', `Bearer ${orgA.token}`);
      expect(markReadA.status).toBe(200);
      expect(markReadA.body.data.isRead).toBe(true);

      expect(await Notification.countDocuments({ orgId: orgA.orgId, isRead: false })).toBe(0);

      clientA.disconnect();
      clientB.disconnect();
    } finally {
      await new Promise((resolve) => io.close(resolve));
      server.close();
    }
  });
});

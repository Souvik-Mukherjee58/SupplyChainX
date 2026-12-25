import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { buildOpenApiDocument } from '../../scripts/generateOpenApi.js';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { Notification } from '../../src/modules/notifications/model.js';
import { AnomalyAlert } from '../../src/modules/anomalies/model.js';
import { DeadLetterRecord } from '../../src/queues/models.js';
import { StockMovement } from '../../src/modules/inventory/model.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

const ISOLATION_CASES = [
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/warehouses/:id',
    url: (ids) => `/api/v1/warehouses/${ids.whId}`,
  },
  {
    method: 'patch',
    methodUpper: 'PATCH',
    path: '/api/v1/warehouses/:id',
    url: (ids) => `/api/v1/warehouses/${ids.whId}`,
    body: () => ({ name: 'Hijack' }),
  },
  {
    method: 'delete',
    methodUpper: 'DELETE',
    path: '/api/v1/warehouses/:id',
    url: (ids) => `/api/v1/warehouses/${ids.whId}`,
  },
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/suppliers/:id',
    url: (ids) => `/api/v1/suppliers/${ids.supId}`,
  },
  {
    method: 'patch',
    methodUpper: 'PATCH',
    path: '/api/v1/suppliers/:id',
    url: (ids) => `/api/v1/suppliers/${ids.supId}`,
    body: () => ({ name: 'Hijack' }),
  },
  {
    method: 'delete',
    methodUpper: 'DELETE',
    path: '/api/v1/suppliers/:id',
    url: (ids) => `/api/v1/suppliers/${ids.supId}`,
  },
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/products/:id',
    url: (ids) => `/api/v1/products/${ids.prodId}`,
  },
  {
    method: 'patch',
    methodUpper: 'PATCH',
    path: '/api/v1/products/:id',
    url: (ids) => `/api/v1/products/${ids.prodId}`,
    body: () => ({ name: 'Hijack' }),
  },
  {
    method: 'delete',
    methodUpper: 'DELETE',
    path: '/api/v1/products/:id',
    url: (ids) => `/api/v1/products/${ids.prodId}`,
  },
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/procurement/requisitions/:id',
    url: (ids) => `/api/v1/procurement/requisitions/${ids.reqId}`,
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/requisitions/:id/submit',
    url: (ids) => `/api/v1/procurement/requisitions/${ids.reqId}/submit`,
    body: () => ({ version: 1 }),
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/requisitions/:id/approve',
    url: (ids) => `/api/v1/procurement/requisitions/${ids.reqId}/approve`,
    body: () => ({ version: 1 }),
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/requisitions/:id/reject',
    url: (ids) => `/api/v1/procurement/requisitions/${ids.reqId}/reject`,
    body: () => ({ version: 1 }),
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/requisitions/:id/convert-to-po',
    url: (ids) => `/api/v1/procurement/requisitions/${ids.reqId}/convert-to-po`,
    body: (ids) => ({
      version: 1,
      supplierId: ids.supId,
      expectedDeliveryDate: new Date().toISOString(),
    }),
  },
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/procurement/purchase-orders/:id',
    url: (ids) => `/api/v1/procurement/purchase-orders/${ids.poId}`,
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/purchase-orders/:id/receive',
    url: (ids) => `/api/v1/procurement/purchase-orders/${ids.poId}/receive`,
    body: (ids) => ({ version: 1, items: [{ productId: ids.prodId, quantityReceived: 1 }] }),
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/purchase-orders/:id/close',
    url: (ids) => `/api/v1/procurement/purchase-orders/${ids.poId}/close`,
    body: () => ({ version: 1 }),
  },
  {
    method: 'patch',
    methodUpper: 'PATCH',
    path: '/api/v1/rbac/users/:id/role',
    url: (ids) => `/api/v1/rbac/users/${ids.pmUserIdA}/role`,
    body: () => ({ role: 'analyst' }),
  },
  {
    method: 'patch',
    methodUpper: 'PATCH',
    path: '/api/v1/rbac/users/:id/status',
    url: (ids) => `/api/v1/rbac/users/${ids.pmUserIdA}/status`,
    body: () => ({ isActive: false }),
  },
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/shipments/:id',
    url: (ids) => `/api/v1/shipments/${ids.shipmentId}`,
  },
  {
    method: 'patch',
    methodUpper: 'PATCH',
    path: '/api/v1/shipments/:id',
    url: (ids) => `/api/v1/shipments/${ids.shipmentId}`,
    body: () => ({ version: 1, origin: 'Hijack' }),
  },
  {
    method: 'delete',
    methodUpper: 'DELETE',
    path: '/api/v1/shipments/:id',
    url: (ids) => `/api/v1/shipments/${ids.shipmentId}`,
  },
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/dlq/:id',
    url: (ids) => `/api/v1/dlq/${ids.dlqId}`,
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/dlq/:id/replay',
    url: (ids) => `/api/v1/dlq/${ids.dlqId}/replay`,
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/shipments/:id/track',
    url: (ids) => `/api/v1/shipments/${ids.shipmentId}/track`,
    body: () => ({ action: 'advance' }),
  },
  {
    // L2 (overnight 5): the shipment cancel route.
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/shipments/:id/cancel',
    url: (ids) => `/api/v1/shipments/${ids.shipmentId}/cancel`,
    body: () => ({ version: 1 }),
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/shipments/:id/predict-delay',
    url: (ids) => `/api/v1/shipments/${ids.shipmentId}/predict-delay`,
    body: () => ({ weatherRiskScore: 0.4 }),
  },
  {
    method: 'patch',
    methodUpper: 'PATCH',
    path: '/api/v1/notifications/:id/read',
    url: (ids) => `/api/v1/notifications/${ids.notifId}/read`,
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/suppliers/:id/documents',
    url: (ids) => `/api/v1/suppliers/${ids.supId}/documents`,
    attach: true,
  },
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/suppliers/:id/documents/:docId',
    url: (ids) => `/api/v1/suppliers/${ids.supId}/documents/${ids.docId}`,
  },
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/anomalies/:id',
    url: (ids) => `/api/v1/anomalies/${ids.anomalyId}`,
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/anomalies/:id/acknowledge',
    url: (ids) => `/api/v1/anomalies/${ids.anomalyId}/acknowledge`,
    body: () => ({ notes: 'Hijack ack' }),
  },
  {
    // G2 (J6): the cancel routes.
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/requisitions/:id/cancel',
    url: (ids) => `/api/v1/procurement/requisitions/${ids.reqId}/cancel`,
    body: () => ({ version: 1 }),
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/purchase-orders/:id/cancel',
    url: (ids) => `/api/v1/procurement/purchase-orders/${ids.poId}/cancel`,
    body: () => ({ version: 1 }),
  },
  {
    // F20 (J5): the new resolve route.
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/anomalies/:id/resolve',
    url: (ids) => `/api/v1/anomalies/${ids.anomalyId}/resolve`,
    body: () => ({ notes: 'Hijack resolve' }),
  },
];

describe('Tenant Isolation Suite (every :id route x other org -> 404)', () => {
  let app;
  let tokenB;
  let ids;

  beforeEach(async () => {
    app = createApp({ config: loadConfig(process.env) });

    const regA = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Tenant Alpha',
      name: 'Alpha Owner',
      email: 'alpha@tenant.test',
      password: 'StrongPassword123!',
    });
    const tokenA = regA.body.data.accessToken;

    const invA = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ email: 'pm-alpha@tenant.test', role: 'procurement_manager' });
    const acceptA = await request(app).post('/api/v1/auth/accept-invite').send({
      token: invA.body.data.inviteToken,
      name: 'Alpha PM',
      password: 'StrongPassword123!',
    });
    const pmTokenA = acceptA.body.data.accessToken;

    const regB = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Tenant Beta',
      name: 'Beta Owner',
      email: 'beta@tenant.test',
      password: 'StrongPassword123!',
    });
    tokenB = regB.body.data.accessToken;

    const whA = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        code: 'WH-A1',
        name: 'Alpha Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 1000,
      });

    const supA = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        code: 'SUP-A1',
        name: 'Alpha Sup',
        category: 'packaging',
        contact: { name: 'Ali', email: 'ali@alphasup.test' },
        leadTimeDays: 3,
      });

    const prodA = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        sku: 'SKU-A1',
        name: 'Alpha Item',
        category: 'packaging',
        unit: 'unit',
        unitCostPaise: 1000,
        reorderPoint: 5,
        safetyStock: 2,
      });

    const reqA = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        warehouseId: whA.body.data._id,
        supplierId: supA.body.data._id,
        submit: true,
        items: [{ productId: prodA.body.data._id, quantity: 5 }],
      });

    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqA.body.data._id}/approve`)
      .set('Authorization', `Bearer ${pmTokenA}`)
      .send({ version: 1 });

    const poA = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqA.body.data._id}/convert-to-po`)
      .set('Authorization', `Bearer ${pmTokenA}`)
      .send({
        version: 2,
        supplierId: supA.body.data._id,
        expectedDeliveryDate: new Date(Date.now() + 86400000).toISOString(),
      });

    const shpA = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ purchaseOrderId: poA.body.data._id, carrierCode: 'SIM-EXPRESS' });

    const notifDoc = await Notification.create({
      orgId: regA.body.data.user.orgId,
      type: 'system',
      title: 'Alpha Private Alert',
      message: 'Confidential org alert',
    });

    const fakeMove = await StockMovement.create({
      orgId: regA.body.data.user.orgId,
      type: 'receipt',
      productId: prodA.body.data._id,
      warehouseId: whA.body.data._id,
      quantityDelta: 50,
      unitCostPaise: 1000,
      totalCostPaise: 50000,
      balanceAfter: 50,
      actorUserId: regA.body.data.user.id,
    });

    const anomDoc = await AnomalyAlert.create({
      orgId: regA.body.data.user.orgId,
      movementId: fakeMove._id,
      productId: prodA.body.data._id,
      warehouseId: whA.body.data._id,
      anomalyScore: 0.4,
      severity: 'warning',
      algorithm: 'robust_zscore',
      modelVersion: 'v1',
    });

    const dlqDoc = await DeadLetterRecord.create({
      orgId: regA.body.data.user.orgId,
      queueName: 'supplychainx-workflows',
      jobName: 'test.echo',
      jobId: 'dlq-iso-1',
      idempotencyKey: `iso-${Date.now()}`,
      payload: { orgId: regA.body.data.user.orgId },
      attemptsMade: 3,
      errorMessage: 'Transient error',
    });

    const docA = await request(app)
      .post(`/api/v1/suppliers/${supA.body.data._id}/documents`)
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', PDF, { filename: 'iso.pdf', contentType: 'application/pdf' });
    expect(docA.status).toBe(201);

    ids = {
      whId: whA.body.data._id,
      supId: supA.body.data._id,
      prodId: prodA.body.data._id,
      reqId: reqA.body.data._id,
      poId: poA.body.data._id,
      shipmentId: shpA.body.data._id,
      notifId: notifDoc._id.toString(),
      anomalyId: anomDoc._id.toString(),
      dlqId: dlqDoc._id.toString(),
      pmUserIdA: acceptA.body.data.user.id,
      docId: docA.body.data.document._id,
    };
  });

  it.each(ISOLATION_CASES)(
    '$methodUpper $path from another org -> 404',
    async ({ method, url, body, attach }) => {
      const reqCall = request(app)[method](url(ids)).set('Authorization', `Bearer ${tokenB}`);
      const res = attach
        ? await reqCall.attach('file', PDF, { filename: 'x.pdf', contentType: 'application/pdf' })
        : body
          ? await reqCall.send(body(ids))
          : await reqCall;
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
      expect(res.body.data).toBeNull();
    }
  );
});

describe('Tenant isolation route walker', () => {
  it('every parameterised route the app mounts has a cross-org case', () => {
    const mounted = Object.entries(buildOpenApiDocument().paths)
      .filter(([p]) => p.includes('{'))
      .flatMap(([p, ops]) =>
        Object.keys(/** @type {object} */ (ops)).map(
          (m) => `${m.toUpperCase()} ${p.replace(/\{(\w+)\}/g, ':$1')}`
        )
      );
    const covered = new Set(ISOLATION_CASES.map((c) => `${c.methodUpper} ${c.path}`));
    expect(mounted.filter((route) => !covered.has(route))).toEqual([]);
    expect(mounted.length).toBeGreaterThanOrEqual(30);
  });
});

import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { InventoryBalance } from '../../src/modules/inventory/model.js';
import { PurchaseOrder } from '../../src/modules/procurement/model.js';

describe('B4 Concurrency Correctness (200 stock movements & 50 PO receipts)', () => {
  it('handles 200 concurrent stock movements on the same (product, warehouse) accurately with zero negative stock', async () => {
    const config = loadConfig(process.env);
    const app = createApp({
      config,
      apiRateLimitPerIp: 5000,
      apiRateLimitPerUser: 5000,
      authRateLimitMax: 100,
    });

    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'Conc Stock Org',
        name: 'Conc Owner',
        email: `conc-stock-${Date.now()}@b4.test`,
        password: 'StrongPassword123!',
      });
    const token = reg.body.data.accessToken;
    const orgId = reg.body.data.user.orgId;

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'WH-B4',
        name: 'B4 Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 500000,
      });

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sku: 'SKU-B4-1',
        name: 'Concurrency Bolt',
        category: 'parts',
        unitCostPaise: 100,
        reorderPoint: 10,
      });

    const productId = prod.body.data._id;
    const warehouseId = wh.body.data._id;

    // Seed 500 units so mixed receipts & issues stay >= 0 cleanly
    const seedRes = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'receipt', productId, warehouseId, quantity: 500, unitCostPaise: 100 });
    expect(seedRes.status).toBe(201);

    // 200 concurrent movements: 120 receipts (+5 each = +600) + 80 issues (-3 each = -240)
    const tasks = [];
    for (let i = 0; i < 200; i += 1) {
      const body =
        i % 5 < 3
          ? { type: 'receipt', productId, warehouseId, quantity: 5, unitCostPaise: 100 }
          : { type: 'issue', productId, warehouseId, quantity: 3 };
      tasks.push(
        request(app)
          .post('/api/v1/inventory/movements')
          .set('Authorization', `Bearer ${token}`)
          .send(body)
      );
    }

    const responses = await Promise.all(tasks);
    const created = responses.filter((r) => r.status === 201);
    const failed = responses.filter((r) => r.status !== 201);

    // Every movement committed OR cleanly rejected without 500 corruption; verify exact sum of committed deltas
    expect(failed.every((r) => r.status === 400)).toBe(true);
    const committedSum = created.reduce(
      (acc, r) => acc + Number(r.body.data.movement.quantityDelta),
      0
    );

    const balance = await InventoryBalance.findOne({ orgId, productId, warehouseId }).lean();
    expect(balance.quantity).toBe(500 + committedSum);
    expect(balance.quantity).toBeGreaterThanOrEqual(0);
    // Notice receipts=+600, issues=-240 on starting 500 -> always >= 260, so all 200 commit!
    expect(created).toHaveLength(200);
    expect(balance.quantity).toBe(860);
    expect(balance.totalValuePaise).toBe(86000);
  }, 60000);

  it('handles 50 concurrent goods receipts on one PO with exact received quantity and optimistic locking', async () => {
    const config = loadConfig(process.env);
    const app = createApp({
      config,
      apiRateLimitPerIp: 5000,
      apiRateLimitPerUser: 5000,
      authRateLimitMax: 100,
    });

    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'Conc PO Org',
        name: 'Requester',
        email: `conc-po-${Date.now()}@b4.test`,
        password: 'StrongPassword123!',
      });
    const ownerToken = reg.body.data.accessToken;
    const orgId = reg.body.data.user.orgId;

    const inv = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: `conc-pm-${Date.now()}@b4.test`, role: 'procurement_manager' });
    const pm = await request(app).post('/api/v1/auth/accept-invite').send({
      token: inv.body.data.inviteToken,
      name: 'PM Approver',
      password: 'StrongPassword123!',
    });
    const pmToken = pm.body.data.accessToken;

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        code: 'WH-PO50',
        name: 'PO50 Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 50000,
      });

    const sup = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        code: 'SUP-PO50',
        name: 'PO50 Supplier',
        category: 'parts',
        contact: { name: 'R', email: 'r@po50.test' },
        leadTimeDays: 3,
      });

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        sku: 'SKU-PO50',
        name: 'PO50 Part',
        category: 'parts',
        unitCostPaise: 250,
        reorderPoint: 10,
      });

    const reqRes = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        warehouseId: wh.body.data._id,
        supplierId: sup.body.data._id,
        submit: true,
        items: [{ productId: prod.body.data._id, quantity: 100 }],
      });
    expect(reqRes.status).toBe(201);
    const appRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/approve`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({ version: 1 });
    expect(appRes.status).toBe(200);
    const poRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/convert-to-po`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({
        version: 2,
        supplierId: sup.body.data._id,
        expectedDeliveryDate: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(poRes.status).toBe(201);

    const poId = poRes.body.data._id;

    const receipts = await Promise.all(
      Array.from({ length: 50 }, () =>
        request(app)
          .post(`/api/v1/procurement/purchase-orders/${poId}/receive`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            version: 1,
            items: [{ productId: prod.body.data._id, quantityReceived: 40 }],
          })
      )
    );

    const statuses = receipts.reduce((m, r) => {
      m[r.status] = (m[r.status] || 0) + 1;
      return m;
    }, {});
    expect(statuses).toEqual({ 201: 1, 409: 49 });

    const finalPo = await PurchaseOrder.findById(poId).lean();
    expect(finalPo.items[0].receivedQty).toBe(40);
    expect(finalPo.status).toBe('PARTIALLY_RECEIVED');

    const bal = await InventoryBalance.findOne({
      orgId,
      productId: prod.body.data._id,
      warehouseId: wh.body.data._id,
    }).lean();
    expect(bal.quantity).toBe(40);
  }, 60000);
});

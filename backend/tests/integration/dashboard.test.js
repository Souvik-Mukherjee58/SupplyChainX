import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';

describe('Dashboard Aggregations (1.8)', () => {
  let app;
  let ownerToken;
  let pmToken;

  beforeEach(async () => {
    app = createApp({ config: loadConfig(process.env) });
    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Dash Org',
      name: 'Dash Owner',
      email: 'dash@org.test',
      password: 'StrongPassword123!',
    });
    ownerToken = reg.body.data.accessToken;

    const inv = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'pm@dash.test', role: 'procurement_manager' });
    const accept = await request(app).post('/api/v1/auth/accept-invite').send({
      token: inv.body.data.inviteToken,
      name: 'Dash PM',
      password: 'StrongPassword123!',
    });
    pmToken = accept.body.data.accessToken;
  });

  it('returns zeroed metrics and null on-time rate for a fresh org', async () => {
    const emptyDash = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(emptyDash.status).toBe(200);
    expect(emptyDash.body.data.inventoryValuePaise).toBe(0);
    expect(emptyDash.body.data.lowStockCount).toBe(0);
    expect(emptyDash.body.data.openPosCount).toBe(0);
    expect(emptyDash.body.data.spendByMonth).toEqual([]);
    expect(emptyDash.body.data.supplierOnTimeRatePct).toBeNull();
  });

  it('aggregates open POs, spend by month, inventory value, low-stock count, and supplier on-time rate', async () => {
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        code: 'WH-D1',
        name: 'Dash Warehouse',
        location: { city: 'Chennai', country: 'IN' },
        capacityUnits: 2000,
      });

    const sup = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        code: 'SUP-D1',
        name: 'Dash Supplier',
        category: 'logistics',
        contact: { name: 'Kiran', email: 'kiran@dashsup.test' },
        leadTimeDays: 4,
      });

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        sku: 'SKU-D1',
        name: 'Pallet Wrap',
        category: 'packaging',
        unit: 'roll',
        unitCostPaise: 1200,
        reorderPoint: 15,
        safetyStock: 5,
      });

    const reqRes = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        warehouseId: wh.body.data._id,
        supplierId: sup.body.data._id,
        submit: true,
        items: [{ productId: prod.body.data._id, quantity: 10, unitCostPaise: 1200 }],
      });

    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/approve`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({ version: 1 });

    const poRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/convert-to-po`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({
        version: 2,
        supplierId: sup.body.data._id,
        expectedDeliveryDate: new Date(Date.now() + 86400000).toISOString(),
      });

    const midDash = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(midDash.body.data.openPosCount).toBe(1);
    expect(midDash.body.data.spendByMonth[0].spendPaise).toBe(12000);

    await request(app)
      .post(`/api/v1/procurement/purchase-orders/${poRes.body.data._id}/receive`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        version: 1,
        items: [{ productId: prod.body.data._id, quantityReceived: 10 }],
      });

    const finalDash = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(finalDash.status).toBe(200);
    expect(finalDash.body.data.inventoryValuePaise).toBe(12000);
    expect(finalDash.body.data.lowStockCount).toBe(1);
    expect(finalDash.body.data.openPosCount).toBe(0);
    expect(finalDash.body.data.supplierOnTimeRatePct).toBe(100);
  });

  it('rejects invalid months or unknown query params on /dashboard/summary with 400', async () => {
    const badMonths = await request(app)
      .get('/api/v1/dashboard/summary?months=99')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(badMonths.status).toBe(400);

    const unknown = await request(app)
      .get('/api/v1/dashboard/summary?unknown=1')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(unknown.status).toBe(400);
  });
});

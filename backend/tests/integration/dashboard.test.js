import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';

describe('Dashboard Aggregations (1.8)', () => {
  it('computes real inventory value, low-stock count, open POs, spend by month, and supplier on-time rate', async () => {
    const app = createApp({ config: loadConfig(process.env) });

    // Register org
    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Dash Org',
      name: 'Dash Owner',
      email: 'dash@org.test',
      password: 'StrongPassword123!',
    });
    const ownerToken = reg.body.data.accessToken;

    // Empty dashboard has zeros and no fake numbers
    const emptyDash = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(emptyDash.status).toBe(200);
    expect(emptyDash.body.data.inventoryValuePaise).toBe(0);
    expect(emptyDash.body.data.lowStockCount).toBe(0);
    expect(emptyDash.body.data.openPosCount).toBe(0);
    expect(emptyDash.body.data.spendByMonth).toEqual([]);
    expect(emptyDash.body.data.supplierOnTimeRatePct).toBeNull();

    // Invite PM for approval
    const inv = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'pm@dash.test', role: 'procurement_manager' });
    const accept = await request(app).post('/api/v1/auth/accept-invite').send({
      token: inv.body.data.inviteToken,
      name: 'Dash PM',
      password: 'StrongPassword123!',
    });
    const pmToken = accept.body.data.accessToken;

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

    // Create requisition -> submit -> approve -> PO (10 rolls @ 1200 = 12000 paise)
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

    // While PO is open: openPosCount === 1
    const midDash = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(midDash.body.data.openPosCount).toBe(1);
    expect(midDash.body.data.spendByMonth).toHaveLength(1);
    expect(midDash.body.data.spendByMonth[0].spendPaise).toBe(12000);

    // Receive full PO on time -> inventoryValuePaise = 12000, lowStockCount = 1 (10 <= 15), openPosCount = 0, onTimeRate = 100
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
});

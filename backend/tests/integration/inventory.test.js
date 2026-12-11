import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';

async function setupOrgWithMasterData(app, suffix) {
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Inv Org ${suffix}`,
      name: `Owner ${suffix}`,
      email: `inv-${suffix}@test.local`,
      password: 'StrongPassword123!',
    });
  const token = reg.body.data.accessToken;

  const wh1 = await request(app)
    .post('/api/v1/warehouses')
    .set('Authorization', `Bearer ${token}`)
    .send({
      code: 'WH-1',
      name: 'Primary Hub',
      location: { city: 'Bengaluru', country: 'IN' },
      capacityUnits: 5000,
    });

  const wh2 = await request(app)
    .post('/api/v1/warehouses')
    .set('Authorization', `Bearer ${token}`)
    .send({
      code: 'WH-2',
      name: 'Secondary Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 5000,
    });

  const prod = await request(app)
    .post('/api/v1/products')
    .set('Authorization', `Bearer ${token}`)
    .send({
      sku: 'SKU-INV-1',
      name: 'Hydraulic Valve',
      category: 'hydraulics',
      unit: 'unit',
      unitCostPaise: 5000,
      reorderPoint: 15,
      safetyStock: 5,
    });

  return {
    token,
    wh1Id: wh1.body.data._id,
    wh2Id: wh2.body.data._id,
    productId: prod.body.data._id,
  };
}

describe('Inventory & Stock Movements (1.6)', () => {
  it('handles receipt, issue, transfer, adjustment, weighted average cost, and low-stock flags', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const { token, wh1Id, wh2Id, productId } = await setupOrgWithMasterData(app, 'a');

    // 1. Receipt 10 @ 1000 paise -> qty 10, total 10000, avg 1000, lowStock false (10 <= 15 -> true!)
    const r1 = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'receipt',
        productId,
        warehouseId: wh1Id,
        quantity: 10,
        unitCostPaise: 1000,
        notes: 'Initial receipt',
      });
    expect(r1.status).toBe(201);
    expect(r1.body.data.balance.quantity).toBe(10);
    expect(r1.body.data.balance.totalValuePaise).toBe(10000);
    expect(r1.body.data.balance.avgCostPaise).toBe(1000);

    // 2. Receipt 10 @ 2000 paise -> qty 20, total 30000, avg 1500, lowStock false (20 > 15)
    const r2 = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'receipt',
        productId,
        warehouseId: wh1Id,
        quantity: 10,
        unitCostPaise: 2000,
      });
    expect(r2.status).toBe(201);
    expect(r2.body.data.balance.quantity).toBe(20);
    expect(r2.body.data.balance.totalValuePaise).toBe(30000);
    expect(r2.body.data.balance.avgCostPaise).toBe(1500);

    // 3. Transfer 8 units from wh1 -> wh2
    const t1 = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'transfer',
        productId,
        warehouseId: wh1Id,
        destinationWarehouseId: wh2Id,
        quantity: 8,
      });
    expect(t1.status).toBe(201);
    expect(t1.body.data.balance.quantity).toBe(12);
    expect(t1.body.data.destinationBalance.quantity).toBe(8);
    // Value conserved across warehouses: 18000 + 12000 = 30000
    expect(
      t1.body.data.balance.totalValuePaise + t1.body.data.destinationBalance.totalValuePaise
    ).toBe(30000);

    // 4. Issue 2 units from wh1 -> remaining 10
    const i1 = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'issue',
        productId,
        warehouseId: wh1Id,
        quantity: 2,
      });
    expect(i1.status).toBe(201);
    expect(i1.body.data.balance.quantity).toBe(10);

    // 5. Adjustment +5 on wh1 -> 15
    const a1 = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'adjustment',
        productId,
        warehouseId: wh1Id,
        quantityDelta: 5,
        notes: 'Cycle count surplus',
      });
    expect(a1.status).toBe(201);
    expect(a1.body.data.balance.quantity).toBe(15);

    // 6. Balances list shows lowStock true on both (15 <= 15, 8 <= 15)
    const balances = await request(app)
      .get('/api/v1/inventory/balances?lowStockOnly=true')
      .set('Authorization', `Bearer ${token}`);
    expect(balances.status).toBe(200);
    expect(balances.body.data).toHaveLength(2);
    expect(balances.body.data[0].isLowStock).toBe(true);

    // 7. Movement history returns all 5 movements
    const history = await request(app)
      .get('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`);
    expect(history.status).toBe(200);
    expect(history.body.data).toHaveLength(5);
  });

  it('rejects any movement that would cause negative stock', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const { token, wh1Id, productId } = await setupOrgWithMasterData(app, 'neg');

    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'receipt',
        productId,
        warehouseId: wh1Id,
        quantity: 5,
        unitCostPaise: 1000,
      });

    const overIssue = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'issue',
        productId,
        warehouseId: wh1Id,
        quantity: 6,
      });
    expect(overIssue.status).toBe(400);
    expect(overIssue.body.error.code).toBe('INSUFFICIENT_STOCK');

    const overAdjust = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'adjustment',
        productId,
        warehouseId: wh1Id,
        quantityDelta: -6,
      });
    expect(overAdjust.status).toBe(400);
    expect(overAdjust.body.error.code).toBe('INSUFFICIENT_STOCK');

    // Stock remained unchanged at 5
    const balances = await request(app)
      .get('/api/v1/inventory/balances')
      .set('Authorization', `Bearer ${token}`);
    expect(balances.body.data[0].quantity).toBe(5);
  });
});

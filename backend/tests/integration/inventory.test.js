import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { AuditLog } from '../../src/modules/audit/model.js';
import { InventoryBalance, StockMovement } from '../../src/modules/inventory/model.js';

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
  const orgId = reg.body.data.user.orgId;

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
    orgId,
    wh1Id: wh1.body.data._id,
    wh2Id: wh2.body.data._id,
    productId: prod.body.data._id,
  };
}

describe('Inventory & Stock Movements (1.6)', () => {
  let app;
  let ctx;

  beforeEach(async () => {
    app = createApp({ config: loadConfig(process.env) });
    ctx = await setupOrgWithMasterData(app, Math.random().toString(36).slice(2, 8));
  });

  it('computes weighted average cost accurately across mixed receipts and issues without float drift', async () => {
    // 3 units @ 100 paise = 300
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'receipt',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        quantity: 3,
        unitCostPaise: 100,
      });

    // + 2 units @ 103 paise = 206 -> 5 units, 506 paise, avg = 101
    const r2 = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'receipt',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        quantity: 2,
        unitCostPaise: 103,
      });
    expect(r2.status).toBe(201);
    expect(r2.body.data.balance.quantity).toBe(5);
    expect(r2.body.data.balance.totalValuePaise).toBe(506);
    expect(r2.body.data.balance.avgCostPaise).toBe(101);

    // Issue 2 units -> issuedValue = (506 * 2) // 5 = 202 -> remaining 3 units, 304 paise
    const i1 = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({ type: 'issue', productId: ctx.productId, warehouseId: ctx.wh1Id, quantity: 2 });
    expect(i1.status).toBe(201);
    expect(i1.body.data.movement.totalCostPaise).toBe(202);
    expect(i1.body.data.balance.quantity).toBe(3);
    expect(i1.body.data.balance.totalValuePaise).toBe(304);

    // Issue remaining 3 units -> remaining value must equal exact 0
    const i2 = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({ type: 'issue', productId: ctx.productId, warehouseId: ctx.wh1Id, quantity: 3 });
    expect(i2.status).toBe(201);
    expect(i2.body.data.movement.totalCostPaise).toBe(304);
    expect(i2.body.data.balance.quantity).toBe(0);
    expect(i2.body.data.balance.totalValuePaise).toBe(0);
  });

  it('transfers stock between warehouses and conserves total integer paise value', async () => {
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'receipt',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        quantity: 20,
        unitCostPaise: 1500,
      });

    const t1 = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'transfer',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        destinationWarehouseId: ctx.wh2Id,
        quantity: 8,
      });
    expect(t1.status).toBe(201);
    expect(t1.body.data.balance.quantity).toBe(12);
    expect(t1.body.data.destinationBalance.quantity).toBe(8);
    expect(
      t1.body.data.balance.totalValuePaise + t1.body.data.destinationBalance.totalValuePaise
    ).toBe(30000);
  });

  it('aborts transfer transaction atomically when destination warehouse does not exist (source unchanged)', async () => {
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'receipt',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        quantity: 10,
        unitCostPaise: 1000,
      });

    const badTransfer = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'transfer',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        destinationWarehouseId: '507f1f77bcf86cd799439099',
        quantity: 5,
      });
    expect(badTransfer.status).toBe(404);

    const bal = await InventoryBalance.findOne({
      orgId: ctx.orgId,
      productId: ctx.productId,
      warehouseId: ctx.wh1Id,
    });
    expect(bal.quantity).toBe(10);
    expect(bal.totalValuePaise).toBe(10000);
    const movementsCount = await StockMovement.countDocuments({ orgId: ctx.orgId });
    expect(movementsCount).toBe(1);
  });

  it('rejects negative stock on issue, transfer, and negative adjustment', async () => {
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'receipt',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        quantity: 5,
        unitCostPaise: 1000,
      });

    const overIssue = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({ type: 'issue', productId: ctx.productId, warehouseId: ctx.wh1Id, quantity: 6 });
    expect(overIssue.status).toBe(400);
    expect(overIssue.body.error.code).toBe('INSUFFICIENT_STOCK');

    const overTransfer = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'transfer',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        destinationWarehouseId: ctx.wh2Id,
        quantity: 6,
      });
    expect(overTransfer.status).toBe(400);
    expect(overTransfer.body.error.code).toBe('INSUFFICIENT_STOCK');

    const overAdjust = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'adjustment',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        quantityDelta: -6,
      });
    expect(overAdjust.status).toBe(400);
    expect(overAdjust.body.error.code).toBe('INSUFFICIENT_STOCK');

    const balances = await request(app)
      .get('/api/v1/inventory/balances')
      .set('Authorization', `Bearer ${ctx.token}`);
    expect(balances.body.data[0].quantity).toBe(5);
  });

  it('supports positive and negative adjustments and records audit logs', async () => {
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'adjustment',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        quantityDelta: 10,
        notes: 'Opening cycle count',
      });

    const negAdj = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'adjustment',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        quantityDelta: -4,
        notes: 'Damaged units',
      });
    expect(negAdj.status).toBe(201);
    expect(negAdj.body.data.balance.quantity).toBe(6);

    const logs = await AuditLog.find({ orgId: ctx.orgId, resource: 'inventory' });
    expect(logs).toHaveLength(2);
  });

  it('filters lowStockOnly balances and paginates movement history', async () => {
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'receipt',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        quantity: 10,
        unitCostPaise: 1000,
      });
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'receipt',
        productId: ctx.productId,
        warehouseId: ctx.wh2Id,
        quantity: 25,
        unitCostPaise: 1000,
      });

    const lowOnly = await request(app)
      .get('/api/v1/inventory/balances?lowStockOnly=true')
      .set('Authorization', `Bearer ${ctx.token}`);
    expect(lowOnly.status).toBe(200);
    expect(lowOnly.body.data).toHaveLength(1);
    expect(lowOnly.body.data[0].isLowStock).toBe(true);

    const hist = await request(app)
      .get('/api/v1/inventory/movements?page=1&limit=1&type=receipt')
      .set('Authorization', `Bearer ${ctx.token}`);
    expect(hist.status).toBe(200);
    expect(hist.body.data).toHaveLength(1);
    expect(hist.body.meta.total).toBe(2);
  });

  it('rejects bad movement payloads, self-transfers, and unknown query params with 400', async () => {
    const selfTransfer = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'transfer',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        destinationWarehouseId: ctx.wh1Id,
        quantity: 5,
      });
    expect(selfTransfer.status).toBe(400);

    const zeroAdj = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${ctx.token}`)
      .send({
        type: 'adjustment',
        productId: ctx.productId,
        warehouseId: ctx.wh1Id,
        quantityDelta: 0,
      });
    expect(zeroAdj.status).toBe(400);

    const badBalQuery = await request(app)
      .get('/api/v1/inventory/balances?extraParam=1')
      .set('Authorization', `Bearer ${ctx.token}`);
    expect(badBalQuery.status).toBe(400);

    const badMovQuery = await request(app)
      .get('/api/v1/inventory/movements?extraParam=1')
      .set('Authorization', `Bearer ${ctx.token}`);
    expect(badMovQuery.status).toBe(400);
  });
});

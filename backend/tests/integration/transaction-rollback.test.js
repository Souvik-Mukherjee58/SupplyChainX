// Purpose: Prove multi-collection writes are atomic — a failure after the first write rolls back every collection.
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { AuditLog } from '../../src/modules/audit/model.js';
import { auditService } from '../../src/modules/audit/service.js';
import { InventoryBalance, StockMovement } from '../../src/modules/inventory/model.js';
import { Product } from '../../src/modules/products/model.js';
import { OutboxEvent } from '../../src/queues/models.js';

/** Audit is the last write inside each transaction, so failing it exercises a mid-transaction abort. */
function failNextAuditWrite() {
  return vi.spyOn(auditService, 'record').mockRejectedValueOnce(new Error('forced audit failure'));
}

async function setup(suffix) {
  const app = createApp({ config: loadConfig(process.env) });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Tx Org ${suffix}`,
      name: `Owner ${suffix}`,
      email: `tx-${suffix}@test.local`,
      password: 'StrongPassword123!',
    });
  const token = reg.body.data.accessToken;
  const auth = { Authorization: `Bearer ${token}` };
  const wh = async (code) =>
    (
      await request(app)
        .post('/api/v1/warehouses')
        .set(auth)
        .send({
          code,
          name: `Hub ${code}`,
          location: { city: 'Pune', country: 'IN' },
          capacityUnits: 1000,
        })
    ).body.data._id;
  const wh1 = await wh('TX-1');
  const wh2 = await wh('TX-2');
  const product = (
    await request(app)
      .post('/api/v1/products')
      .set(auth)
      .send({
        sku: `SKU-TX-${suffix}`,
        name: 'Rollback Widget',
        category: 'test',
        unit: 'unit',
        unitCostPaise: 1000,
        reorderPoint: 0,
        safetyStock: 0,
      })
  ).body.data._id;
  return { app, auth, wh1, wh2, product };
}

describe('transaction rollback on a forced mid-write failure', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('receipt: balance, stock movement and outbox rows are all rolled back', async () => {
    const { app, auth, wh1, product } = await setup('rcpt');
    const auditBefore = await AuditLog.countDocuments();
    failNextAuditWrite();

    const res = await request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .send({
        type: 'receipt',
        productId: product,
        warehouseId: wh1,
        quantity: 40,
        unitCostPaise: 1000,
      });

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(await InventoryBalance.countDocuments({ productId: product })).toBe(0);
    expect(await StockMovement.countDocuments({ productId: product })).toBe(0);
    expect(await OutboxEvent.countDocuments({ 'payload.productId': product })).toBe(0);
    expect(await AuditLog.countDocuments()).toBe(auditBefore);
  });

  it('transfer: source and destination balances keep their committed values', async () => {
    const { app, auth, wh1, wh2, product } = await setup('xfer');
    const seeded = await request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .send({
        type: 'receipt',
        productId: product,
        warehouseId: wh1,
        quantity: 100,
        unitCostPaise: 1000,
      });
    expect(seeded.status).toBe(201);
    const movementsBefore = await StockMovement.countDocuments({ productId: product });
    failNextAuditWrite();

    const res = await request(app).post('/api/v1/inventory/movements').set(auth).send({
      type: 'transfer',
      productId: product,
      warehouseId: wh1,
      destinationWarehouseId: wh2,
      quantity: 30,
    });

    expect(res.status).toBe(500);
    const source = await InventoryBalance.findOne({ productId: product, warehouseId: wh1 }).lean();
    expect(source?.quantity).toBe(100);
    expect(source?.totalValuePaise).toBe(100_000);
    expect(await InventoryBalance.countDocuments({ productId: product, warehouseId: wh2 })).toBe(0);
    expect(await StockMovement.countDocuments({ productId: product })).toBe(movementsBefore);
  });

  it('product create: the product row is rolled back with its audit entry', async () => {
    const { app, auth } = await setup('prod');
    failNextAuditWrite();

    const res = await request(app).post('/api/v1/products').set(auth).send({
      sku: 'SKU-TX-ROLLBACK',
      name: 'Never Persisted',
      category: 'test',
      unit: 'unit',
      unitCostPaise: 10,
      reorderPoint: 0,
      safetyStock: 0,
    });

    expect(res.status).toBe(500);
    expect(await Product.countDocuments({ sku: 'SKU-TX-ROLLBACK' })).toBe(0);
  });

  it('a later identical request succeeds once the failure clears (nothing half-written blocks it)', async () => {
    const { app, auth, wh1, product } = await setup('retry');
    failNextAuditWrite();
    const body = {
      type: 'receipt',
      productId: product,
      warehouseId: wh1,
      quantity: 5,
      unitCostPaise: 1000,
    };
    expect(
      (await request(app).post('/api/v1/inventory/movements').set(auth).send(body)).status
    ).toBe(500);

    const ok = await request(app).post('/api/v1/inventory/movements').set(auth).send(body);

    expect(ok.status).toBe(201);
    expect(await StockMovement.countDocuments({ productId: product })).toBe(1);
    const balance = await InventoryBalance.findOne({ productId: product, warehouseId: wh1 }).lean();
    expect(balance?.quantity).toBe(5);
  });
});

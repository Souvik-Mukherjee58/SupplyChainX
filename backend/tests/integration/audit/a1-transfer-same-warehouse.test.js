// Purpose: Audit A1. A transfer whose source and destination are the same warehouse, written with different letter case, is refused; before, it loaded one balance twice and lost the moved stock.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { InventoryBalance } from '../../../src/modules/inventory/model.js';

describe('transfer to the same warehouse in another letter case (A1)', () => {
  it('is refused and the stock is unchanged', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: `A1 ${crypto.randomUUID()}`,
        name: 'Owner',
        email: `a1-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({
        code: 'WH-A1',
        name: 'Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 1000,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set(auth)
      .send({ sku: 'SKU-A1', name: 'Part', category: 'parts', unitCostPaise: 100 });
    const warehouseId = String(wh.body.data._id);
    const productId = String(prod.body.data._id);
    await request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .send({ type: 'receipt', productId, warehouseId, quantity: 100, unitCostPaise: 100 });

    const transfer = await request(app).post('/api/v1/inventory/movements').set(auth).send({
      type: 'transfer',
      productId,
      warehouseId: warehouseId.toLowerCase(),
      destinationWarehouseId: warehouseId.toUpperCase(),
      quantity: 40,
    });
    expect(transfer.status).toBe(400);

    const row = await InventoryBalance.findOne({ productId }).lean();
    expect(row?.quantity).toBe(100);
  });
});

// Purpose: overnight-5 L4/G10. A product (or warehouse) being deleted and its first stock movement cannot both commit: the movement that creates the stock position writes the product and the warehouse, so it conflicts with the delete instead of leaving stock on a deleted product.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { InventoryBalance } from '../../../src/modules/inventory/model.js';
import { Product } from '../../../src/modules/products/model.js';

describe('delete versus first movement (G10)', () => {
  it('a delete committing during the first movement leaves no stock on the deleted product', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'G10',
        name: 'Owner',
        email: `g10-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({ code: 'WH-G10', name: 'Hub', location: { city: 'Pune' }, capacityUnits: 100 });
    const prod = await request(app)
      .post('/api/v1/products')
      .set(auth)
      .send({ sku: 'SKU-G10', name: 'Part', category: 'parts', unitCostPaise: 100 });

    // The delete's transaction has removed the product but not committed yet.
    const deleting = await mongoose.startSession();
    deleting.startTransaction();
    await Product.deleteOne({ _id: prod.body.data._id }, { session: deleting });
    const moving = request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .send({
        type: 'receipt',
        warehouseId: wh.body.data._id,
        productId: prod.body.data._id,
        quantity: 5,
        unitCostPaise: 100,
      })
      .then((res) => res);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await deleting.commitTransaction();
    await deleting.endSession();

    const res = await moving;
    expect(res.status).toBe(404);
    expect(await InventoryBalance.countDocuments({ productId: prod.body.data._id })).toBe(0);
  });
});

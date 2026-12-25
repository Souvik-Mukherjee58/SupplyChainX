// Purpose: J5 / audit-1 F30. The balance list's total counts only balances it can show: deleting a product or a warehouse (allowed once its stock is zero) removes its empty balances, so pages are full and totalPages is right.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';

describe('balance pages after a delete (F30)', () => {
  it('an emptied product or warehouse that is deleted leaves no balance behind', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'F30',
        name: 'Owner',
        email: `f30-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const warehouse = async (/** @type {string} */ code) =>
      (
        await request(app)
          .post('/api/v1/warehouses')
          .set(auth)
          .send({ code, name: code, location: { city: 'Pune', country: 'IN' }, capacityUnits: 50 })
      ).body.data._id;
    const product = async (/** @type {string} */ sku) =>
      (
        await request(app)
          .post('/api/v1/products')
          .set(auth)
          .send({ sku, name: sku, category: 'parts', unitCostPaise: 100 })
      ).body.data._id;
    const [whKeep, whGone] = [await warehouse('WH-KEEP'), await warehouse('WH-GONE')];
    const [pKeep, pGone] = [await product('SKU-KEEP'), await product('SKU-GONE')];
    const move = (/** @type {string} */ type, /** @type {string} */ wh, /** @type {string} */ p) =>
      request(app)
        .post('/api/v1/inventory/movements')
        .set(auth)
        .send({
          type,
          warehouseId: wh,
          productId: p,
          quantity: 2,
          ...(type === 'receipt' ? { unitCostPaise: 100 } : {}),
        });
    await move('receipt', whKeep, pKeep);
    for (const [wh, p] of [
      [whKeep, pGone],
      [whGone, pKeep],
    ]) {
      expect((await move('receipt', wh, p)).status).toBe(201);
      expect((await move('issue', wh, p)).status).toBe(201);
    }
    expect((await request(app).delete(`/api/v1/products/${pGone}`).set(auth)).status).toBe(200);
    expect((await request(app).delete(`/api/v1/warehouses/${whGone}`).set(auth)).status).toBe(200);

    const page = await request(app).get('/api/v1/inventory/balances?page=1&limit=10').set(auth);
    expect(page.status).toBe(200);
    expect(page.body.data).toHaveLength(1);
    expect(page.body.meta.total).toBe(1);
  });
});

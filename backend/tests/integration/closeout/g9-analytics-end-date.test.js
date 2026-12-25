// Purpose: overnight-5 L4/G9. The analytics end date is inclusive: a date-only end date (what the dashboard's date picker sends) covers that whole day, so today's movements count when the range ends today.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';

describe('analytics end date (G9)', () => {
  it('a range ending today includes what happened today', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'G9',
        name: 'Owner',
        email: `g9-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({ code: 'WH-G9', name: 'Hub', location: { city: 'Pune' }, capacityUnits: 100 });
    const prod = await request(app)
      .post('/api/v1/products')
      .set(auth)
      .send({ sku: 'SKU-G9', name: 'Part', category: 'parts', unitCostPaise: 100 });
    const move = (/** @type {string} */ type, /** @type {number} */ quantity) =>
      request(app)
        .post('/api/v1/inventory/movements')
        .set(auth)
        .send({
          type,
          warehouseId: wh.body.data._id,
          productId: prod.body.data._id,
          quantity,
          ...(type === 'receipt' ? { unitCostPaise: 100 } : {}),
        });
    await move('receipt', 10);
    await move('issue', 4);
    const today = new Date().toISOString().slice(0, 10);
    const res = await request(app)
      .get(`/api/v1/analytics/overview?startDate=${today}&endDate=${today}`)
      .set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data.totals.cogsPaise).toBe(400);
  });
});

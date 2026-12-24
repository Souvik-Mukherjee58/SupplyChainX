// Purpose: J5 / audit-1 F1. A PATCH changes only the fields it sends: create-time defaults (reorder point, safety stock, lead time, active flags...) are never re-applied to fields the update leaves out.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';

describe('partial updates keep the fields they do not send (F1)', () => {
  it('products, suppliers and warehouses', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'F1',
        name: 'Owner',
        email: `f1-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const sup = await request(app)
      .post('/api/v1/suppliers')
      .set(auth)
      .send({
        code: 'SUP-F1',
        name: 'Sup',
        category: 'parts',
        contact: { name: 'C', email: 'c@s.test' },
        leadTimeDays: 21,
        isActive: false,
      });
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({
        code: 'WH-F1',
        name: 'Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 10,
        isActive: false,
      });
    const prod = await request(app).post('/api/v1/products').set(auth).send({
      sku: 'SKU-F1',
      name: 'Part',
      category: 'parts',
      unit: 'box',
      unitCostPaise: 100,
      reorderPoint: 40,
      safetyStock: 12,
      preferredSupplierId: sup.body.data._id,
      isActive: false,
    });

    const p = await request(app)
      .patch(`/api/v1/products/${prod.body.data._id}`)
      .set(auth)
      .send({ name: 'Renamed' });
    expect(p.status).toBe(200);
    expect(p.body.data).toMatchObject({
      name: 'Renamed',
      unit: 'box',
      reorderPoint: 40,
      safetyStock: 12,
      preferredSupplierId: sup.body.data._id,
      isActive: false,
    });
    const s = await request(app)
      .patch(`/api/v1/suppliers/${sup.body.data._id}`)
      .set(auth)
      .send({ name: 'Renamed' });
    expect(s.status).toBe(200);
    expect(s.body.data).toMatchObject({ name: 'Renamed', leadTimeDays: 21, isActive: false });
    const w = await request(app)
      .patch(`/api/v1/warehouses/${wh.body.data._id}`)
      .set(auth)
      .send({ name: 'Renamed' });
    expect(w.status).toBe(200);
    expect(w.body.data).toMatchObject({ name: 'Renamed', isActive: false });
  });
});

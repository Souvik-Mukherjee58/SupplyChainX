// Purpose: Contract the frontend relies on (ADR-036): an omitted unit cost is priced by the API (product cost, or running average for adjustments); an explicit 0 is kept as a real zero.
import crypto from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';

/** @type {import('express').Express} */
let app;
/** @type {Record<string, string>} */
let auth;
/** @type {{ productId: string, warehouseId: string }} */
let ids;

beforeEach(async () => {
  app = createApp({ config: loadConfig(process.env) });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Cost ${crypto.randomUUID()}`,
      name: 'Owner',
      email: `cost-${crypto.randomUUID()}@test.dev`,
      password: 'StrongPassword123!',
    });
  auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(auth)
    .send({
      code: 'WH-C',
      name: 'Cost Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 100,
    });
  const prod = await request(app)
    .post('/api/v1/products')
    .set(auth)
    .send({ sku: 'SKU-C', name: 'Costed', category: 'parts', unitCostPaise: 2500 });
  ids = { productId: prod.body.data._id, warehouseId: wh.body.data._id };
});

const move = (/** @type {Record<string, unknown>} */ body) =>
  request(app)
    .post('/api/v1/inventory/movements')
    .set(auth)
    .send({ ...ids, ...body });

const balance = async () =>
  (await request(app).get('/api/v1/inventory/balances').query(ids).set(auth)).body.data[0];

describe('unit cost fallback contract', () => {
  it('a receipt without a unit cost is valued at the product cost', async () => {
    const res = await move({ type: 'receipt', quantity: 4 });
    expect(res.status).toBe(201);
    expect(res.body.data.movement.unitCostPaise).toBe(2500);
    expect((await balance()).totalValuePaise).toBe(10000);
  });

  it('a receipt with an explicit 0 cost is valued at zero', async () => {
    const res = await move({ type: 'receipt', quantity: 4, unitCostPaise: 0 });
    expect(res.status).toBe(201);
    expect(res.body.data.movement.unitCostPaise).toBe(0);
    expect((await balance()).totalValuePaise).toBe(0);
  });

  it('a positive adjustment without a unit cost uses the running average cost', async () => {
    await move({ type: 'receipt', quantity: 2, unitCostPaise: 3000 });
    const res = await move({ type: 'adjustment', quantityDelta: 2 });
    expect(res.status).toBe(201);
    expect(res.body.data.movement.unitCostPaise).toBe(3000);
    expect((await balance()).totalValuePaise).toBe(12000);
  });

  it('a requisition line without a unit cost is priced at the product cost; an explicit 0 is kept', async () => {
    const omitted = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set(auth)
      .send({ warehouseId: ids.warehouseId, items: [{ productId: ids.productId, quantity: 3 }] });
    expect(omitted.status).toBe(201);
    expect(omitted.body.data.items[0]).toMatchObject({ unitCostPaise: 2500, lineTotalPaise: 7500 });

    const zero = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set(auth)
      .send({
        warehouseId: ids.warehouseId,
        items: [{ productId: ids.productId, quantity: 3, unitCostPaise: 0 }],
      });
    expect(zero.body.data.items[0]).toMatchObject({ unitCostPaise: 0, lineTotalPaise: 0 });
  });
});

// Purpose: Contract the frontend relies on (ADR-036): reorder point and safety stock left out of a new product take the API defaults (10 and 5), an explicit 0 is kept, and warehouse capacity is required.
import crypto from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';

/** @type {import('express').Express} */
let app;
/** @type {Record<string, string>} */
let auth;

beforeEach(async () => {
  app = createApp({ config: loadConfig(process.env) });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Defaults ${crypto.randomUUID()}`,
      name: 'Owner',
      email: `defaults-${crypto.randomUUID()}@test.dev`,
      password: 'StrongPassword123!',
    });
  auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
});

const product = (/** @type {Record<string, unknown>} */ extra) =>
  request(app)
    .post('/api/v1/products')
    .set(auth)
    .send({
      sku: `SKU-${crypto.randomUUID().slice(0, 6)}`,
      name: 'Part',
      category: 'parts',
      unitCostPaise: 100,
      ...extra,
    });

describe('numeric defaults contract', () => {
  it('a product without reorder point and safety stock gets the defaults 10 and 5', async () => {
    const res = await product({});
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ reorderPoint: 10, safetyStock: 5 });
  });

  it('an explicit zero reorder point and safety stock are kept', async () => {
    const res = await product({ reorderPoint: 0, safetyStock: 0 });
    expect(res.body.data).toMatchObject({ reorderPoint: 0, safetyStock: 0 });
  });

  it('a warehouse without capacity is refused; an explicit zero capacity is accepted', async () => {
    const base = { name: 'Hub', location: { city: 'Pune', country: 'IN' } };
    const missing = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({ code: 'WH-A', ...base });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('VALIDATION_ERROR');
    const zero = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({ code: 'WH-B', ...base, capacityUnits: 0 });
    expect(zero.status).toBe(201);
    expect(zero.body.data.capacityUnits).toBe(0);
  });
});

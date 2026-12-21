// Purpose: Edge behaviours at the HTTP and workflow boundary: Idempotency-Key bounds and in-flight keys, queue-depth metrics, and unknown carriers.
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { createCarrierAdapter } from '../../src/modules/shipments/carrierAdapter.js';

const WAREHOUSE = {
  code: 'WH-E',
  name: 'Edge Hub',
  location: { city: 'Pune', country: 'IN' },
  capacityUnits: 10,
};

/** @type {import('express').Express} */
let app;
/** @type {Record<string, string>} */
let auth;
/** @type {Record<string, unknown>} */
let movement;

beforeEach(async () => {
  app = createApp({ config: loadConfig({ ...process.env, METRICS_TOKEN: '' }) });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'Edge Org',
      name: 'Owner',
      email: `edge-${Date.now()}-${Math.random()}@test.dev`,
      password: 'StrongPassword123!',
    });
  auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const wh = await request(app).post('/api/v1/warehouses').set(auth).send(WAREHOUSE);
  const prod = await request(app)
    .post('/api/v1/products')
    .set(auth)
    .send({ sku: 'SKU-E', name: 'Edge Part', category: 'parts', unitCostPaise: 100 });
  movement = {
    type: 'receipt',
    warehouseId: wh.body.data._id,
    productId: prod.body.data._id,
    quantity: 3,
    unitCostPaise: 100,
  };
});

const movementCount = async () =>
  (await request(app).get('/api/v1/inventory/movements').set(auth)).body.meta.total;

describe('Idempotency-Key', () => {
  it.each([
    ['too short', 'abc'],
    ['too long', 'k'.repeat(129)],
  ])('a key that is %s is a 400 and nothing is written', async (_name, key) => {
    const res = await request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .set('Idempotency-Key', key)
      .send(movement);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await movementCount()).toBe(0);
  });

  it('a key whose first request is still running gets 409 IDEMPOTENCY_IN_PROGRESS', async () => {
    const done = await request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .set('Idempotency-Key', 'edge-key-done')
      .send(movement);
    expect(done.status).toBe(201);
    const records = mongoose.connection.collection('httpidempotencyrecords');
    const stored = await records.findOne({ key: 'edge-key-done' });
    expect(stored).not.toBeNull();
    // The same request, under a second key, as if its first attempt had not finished yet.
    await records.insertOne({
      ...stored,
      _id: new mongoose.Types.ObjectId(),
      key: 'edge-key-running',
      status: 'IN_PROGRESS',
    });

    const res = await request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .set('Idempotency-Key', 'edge-key-running')
      .send(movement);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('IDEMPOTENCY_IN_PROGRESS');
    expect(await movementCount()).toBe(1);
  });
});

describe('queue-depth metrics', () => {
  it('reports waiting, active and delayed jobs, and still answers if the queue cannot be read', async () => {
    app.locals['workflowsQueue'] = {
      name: 'edge-queue',
      getJobCounts: vi.fn(async () => ({ waiting: 4, active: 2, delayed: 1 })),
    };
    const ok = await request(app).get('/metrics');
    expect(ok.status).toBe(200);
    expect(ok.text).toContain(
      'supplychainx_bullmq_queue_depth{queue="edge-queue",state="waiting"} 4'
    );
    expect(ok.text).toContain(
      'supplychainx_bullmq_queue_depth{queue="edge-queue",state="active"} 2'
    );
    expect(ok.text).toContain(
      'supplychainx_bullmq_queue_depth{queue="edge-queue",state="delayed"} 1'
    );

    app.locals['workflowsQueue'] = {
      getJobCounts: vi.fn(async () => {
        throw new Error('redis down');
      }),
    };
    expect((await request(app).get('/metrics')).status).toBe(200);
  });
});

describe('carrier adapters', () => {
  it('refuses a carrier code outside the supported set', () => {
    expect(() => createCarrierAdapter('NOT-A-CARRIER')).toThrow(
      'Unsupported simulated carrier: NOT-A-CARRIER'
    );
  });
});

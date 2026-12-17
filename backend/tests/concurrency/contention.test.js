// Purpose: Prove tight-contention stock issues never oversell and Idempotency-Key requests apply once, even when fired in parallel.
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import '../../src/middleware/idempotencyKey.js';
import { InventoryBalance, StockMovement } from '../../src/modules/inventory/model.js';

/** @param {string} label */
async function setup(label) {
  const app = createApp({
    config: loadConfig(process.env),
    apiRateLimitPerIp: 5000,
    apiRateLimitPerUser: 5000,
    authRateLimitMax: 100,
  });
  const unique = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Contention ${unique}`,
      name: 'Owner',
      email: `${unique}@contention.test`,
      password: 'StrongPassword123!',
    });
  const token = reg.body.data.accessToken;
  const orgId = reg.body.data.user.orgId;
  const auth = { Authorization: `Bearer ${token}` };
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(auth)
    .send({
      code: 'WH-C',
      name: 'Contention Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 1e6,
    });
  const prod = await request(app).post('/api/v1/products').set(auth).send({
    sku: 'SKU-C',
    name: 'Contended',
    category: 'parts',
    unitCostPaise: 100,
    reorderPoint: 0,
  });
  const ids = { productId: prod.body.data._id, warehouseId: wh.body.data._id };
  /** @param {number} quantity */
  const receive = (quantity) =>
    request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .send({ type: 'receipt', ...ids, quantity, unitCostPaise: 100 });
  /** @param {number} quantity @param {Record<string, string>} [headers] */
  const issue = (quantity, headers = {}) =>
    request(app)
      .post('/api/v1/inventory/movements')
      .set({ ...auth, ...headers })
      .send({ type: 'issue', ...ids, quantity });
  const balance = async () =>
    (await InventoryBalance.findOne({ orgId, ...ids }).lean())?.quantity ?? 0;
  return { app, orgId, ids, receive, issue, balance };
}

describe('stock contention: concurrent issues cannot oversell', () => {
  it('two concurrent issues of 6 against 10 on hand: exactly one wins, every round', async () => {
    const { receive, issue, balance } = await setup('two-issues');
    for (let round = 0; round < 10; round += 1) {
      const onHand = await balance();
      expect((await receive(10 - onHand)).status).toBe(201);
      const results = await Promise.all([issue(6), issue(6)]);
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([201, 400]);
      const loser = results.find((r) => r.status === 400);
      expect(loser?.body.error.code).toBe('INSUFFICIENT_STOCK');
      expect(await balance()).toBe(4);
    }
  });

  it('25 concurrent single-unit issues against 10 on hand: exactly 10 succeed and stock ends at 0', async () => {
    const { receive, issue, balance, orgId, ids } = await setup('many-issues');
    expect((await receive(10)).status).toBe(201);
    const results = await Promise.all(Array.from({ length: 25 }, () => issue(1)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(10);
    expect(results.filter((r) => r.status === 400)).toHaveLength(15);
    expect(
      results.every((r) => r.status === 201 || r.body.error.code === 'INSUFFICIENT_STOCK')
    ).toBe(true);
    expect(await balance()).toBe(0);
    expect(await StockMovement.countDocuments({ orgId, ...ids, type: 'issue' })).toBe(10);
  });
});

describe('Idempotency-Key under parallel requests', () => {
  it('ten parallel requests with one key apply the movement exactly once', async () => {
    const { receive, issue, balance, orgId, ids } = await setup('idem-parallel');
    expect((await receive(100)).status).toBe(201);
    const headers = { 'Idempotency-Key': `parallel-${Date.now()}` };
    const results = await Promise.all(Array.from({ length: 10 }, () => issue(7, headers)));

    const fresh = results.filter((r) => r.status === 201 && !r.headers['x-idempotency-replayed']);
    const replayed = results.filter((r) => r.headers['x-idempotency-replayed'] === 'true');
    const inProgress = results.filter((r) => r.status === 409);
    expect(fresh).toHaveLength(1);
    expect(fresh.length + replayed.length + inProgress.length).toBe(10);
    expect(inProgress.every((r) => r.body.error.code === 'IDEMPOTENCY_IN_PROGRESS')).toBe(true);
    for (const r of replayed) expect(r.body).toEqual(fresh[0]?.body);

    expect(await balance()).toBe(93);
    expect(await StockMovement.countDocuments({ orgId, ...ids, type: 'issue' })).toBe(1);
  });

  it('a retry sent the moment the first response arrives is replayed, never reported in progress', async () => {
    const { receive, issue, balance } = await setup('idem-retry');
    expect((await receive(1000)).status).toBe(201);
    for (let i = 0; i < 30; i += 1) {
      const headers = { 'Idempotency-Key': `retry-${i}-${Date.now()}` };
      const first = await issue(1, headers);
      expect(first.status).toBe(201);
      const record = await mongoose
        .model('HttpIdempotencyRecord')
        .findOne({ key: headers['Idempotency-Key'] })
        .lean();
      expect(record?.status).toBe('COMPLETED');
      const retry = await issue(1, headers);
      expect(retry.status).toBe(201);
      expect(retry.headers['x-idempotency-replayed']).toBe('true');
      expect(retry.body).toEqual(first.body);
    }
    expect(await balance()).toBe(970);
  });

  it('acknowledges success only after the completed record is stored, even when the store is slow', async () => {
    const { receive, issue, balance } = await setup('idem-slow-store');
    expect((await receive(50)).status).toBe(201);
    const Record = mongoose.model('HttpIdempotencyRecord');
    const realUpdateOne = Record.updateOne.bind(Record);
    const slow = vi
      .spyOn(Record, 'updateOne')
      .mockImplementation((/** @type {any[]} */ ...args) => {
        const query = realUpdateOne(...args);
        return /** @type {any} */ ({
          then: (/** @type {any} */ ok, /** @type {any} */ fail) =>
            new Promise((r) => setTimeout(r, 300)).then(() => query).then(ok, fail),
          catch: (/** @type {any} */ fail) =>
            new Promise((r) => setTimeout(r, 300)).then(() => query).catch(fail),
        });
      });
    try {
      const headers = { 'Idempotency-Key': `slow-store-${Date.now()}` };
      const first = await issue(5, headers);
      expect(first.status).toBe(201);
      const retry = await issue(5, headers);
      expect(retry.status).toBe(201);
      expect(retry.headers['x-idempotency-replayed']).toBe('true');
      expect(await balance()).toBe(45);
    } finally {
      slow.mockRestore();
    }
  });
});

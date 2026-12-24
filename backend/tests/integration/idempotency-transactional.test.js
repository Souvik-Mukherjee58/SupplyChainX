// Purpose: J1. The Idempotency-Key record is completed inside the same transaction as the business write, for every endpoint that takes a key: a failure after the commit still replays the result, a request that outlives its lease cannot also commit once a retry has taken its key over (exactly one business write), and no endpoint completes its key outside its transaction.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { idempotencyStore } from '../../src/middleware/idempotencyStore.js';

const PASSWORD = 'StrongPassword123!';
const MOVEMENTS = '/api/v1/inventory/movements';

/** @type {import('express').Express} */
let app;
/** @type {{ owner: Record<string, string>, pm: Record<string, string> }} */
let auth;
/** @type {{ warehouseId: string, productId: string, supplierId: string }} */
let ids;
/** @type {{ fail: boolean }} */
const afterCommit = { fail: false };

afterEach(() => {
  vi.restoreAllMocks();
  afterCommit.fail = false;
});

beforeEach(async () => {
  app = createApp({
    config: loadConfig(process.env),
    authRateLimitMax: 1000,
    // Runs after the movement's transaction has committed, before the response is sent.
    onOutboxEvents: async () => {
      if (afterCommit.fail) throw new Error('crash after commit');
    },
  });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'Tx Org',
      name: 'Owner',
      email: `tx-${crypto.randomUUID()}@test.dev`,
      password: PASSWORD,
    });
  const owner = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const invite = await request(app)
    .post('/api/v1/rbac/invites')
    .set(owner)
    .send({ email: `pm-${crypto.randomUUID()}@test.dev`, role: 'procurement_manager' });
  const accepted = await request(app)
    .post('/api/v1/auth/accept-invite')
    .send({ token: invite.body.data.inviteToken, name: 'PM', password: PASSWORD });
  auth = { owner, pm: { Authorization: `Bearer ${accepted.body.data.accessToken}` } };
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(owner)
    .send({
      code: 'WH-T',
      name: 'Tx Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 1000,
    });
  const prod = await request(app).post('/api/v1/products').set(owner).send({
    sku: 'SKU-T',
    name: 'Tx Part',
    category: 'parts',
    unitCostPaise: 100,
    reorderPoint: 1,
  });
  const sup = await request(app)
    .post('/api/v1/suppliers')
    .set(owner)
    .send({
      code: 'SUP-T',
      name: 'Tx Supplier',
      category: 'parts',
      contact: { name: 'C', email: 'c@sup.test' },
      leadTimeDays: 5,
    });
  ids = {
    warehouseId: wh.body.data._id,
    productId: prod.body.data._id,
    supplierId: sup.body.data._id,
  };
});

const receipt = () => ({
  type: 'receipt',
  warehouseId: ids.warehouseId,
  productId: ids.productId,
  quantity: 4,
  unitCostPaise: 100,
});
const movementCount = async () =>
  (await request(app).get(MOVEMENTS).set(auth.owner)).body.meta.total;
/** @param {string} key @param {Record<string, unknown>} [body] */
const postMovement = (key, body = receipt()) =>
  request(app).post(MOVEMENTS).set(auth.owner).set('Idempotency-Key', key).send(body);
const records = () => mongoose.connection.collection('httpidempotencyrecords');

describe('idempotency completes with the business write (J1)', () => {
  it('a failure after the commit still leaves the key completed: the retry replays, one write', async () => {
    afterCommit.fail = true;
    const first = await postMovement('j1-crash');
    expect(first.status).toBe(500);
    afterCommit.fail = false;
    const retry = await postMovement('j1-crash');
    expect(retry.status).toBe(201);
    expect(retry.headers['x-idempotency-replayed']).toBe('true');
    expect(await movementCount()).toBe(1);
  });

  it('a request that outlives its lease cannot commit after a retry took its key over', async () => {
    const original = idempotencyStore.completeInSession.bind(idempotencyStore);
    /** @type {() => void} */
    let releaseFirst = () => {};
    const firstBlocked = new Promise((resolve) => {
      let calls = 0;
      vi.spyOn(idempotencyStore, 'completeInSession').mockImplementation(async (args) => {
        calls += 1;
        if (calls === 1) {
          // The first request has written its movement and now stalls inside its transaction.
          resolve(undefined);
          await new Promise((r) => (releaseFirst = () => r(undefined)));
        }
        return original(args);
      });
    });
    // supertest sends on then(); start each request now, not at the final await.
    const first = postMovement('j1-lease').then((r) => r);
    await firstBlocked;
    // Its lease runs out while it is stalled.
    await records().updateOne(
      { key: 'j1-lease' },
      { $set: { leaseExpiresAt: new Date(Date.now() - 1000) } }
    );
    const retry = postMovement('j1-lease').then((r) => r);
    await new Promise((r) => setTimeout(r, 300));
    releaseFirst();
    const [a, b] = await Promise.all([first, retry]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await movementCount()).toBe(1);
    const stored = await records().findOne({ key: 'j1-lease' });
    expect(stored?.status).toBe('COMPLETED');
    const winner = a.status === 201 ? a : b;
    expect(JSON.parse(JSON.stringify(stored?.responseBody))).toEqual(winner.body);
  });

  it('every endpoint that takes a key completes it inside its transaction', async () => {
    const outside = vi.spyOn(idempotencyStore, 'complete');
    const key = () => `j1-${crypto.randomUUID()}`;
    const keyed = (
      /** @type {Record<string, string>} */ who,
      /** @type {string} */ path,
      /** @type {unknown} */ body
    ) => request(app).post(path).set(who).set('Idempotency-Key', key()).send(body);

    expect((await keyed(auth.owner, MOVEMENTS, receipt())).status).toBe(201);
    const req = await keyed(auth.owner, '/api/v1/procurement/requisitions', {
      warehouseId: ids.warehouseId,
      supplierId: ids.supplierId,
      submit: true,
      items: [{ productId: ids.productId, quantity: 5 }],
    });
    expect(req.status).toBe(201);
    const approved = await request(app)
      .post(`/api/v1/procurement/requisitions/${req.body.data._id}/approve`)
      .set(auth.pm)
      .send({ version: req.body.data.version });
    const po = await keyed(
      auth.pm,
      `/api/v1/procurement/requisitions/${approved.body.data._id}/convert-to-po`,
      {
        version: approved.body.data.version,
        supplierId: ids.supplierId,
        expectedDeliveryDate: new Date(Date.now() + 86400000).toISOString(),
      }
    );
    expect(po.status).toBe(201);
    const shipment = await keyed(auth.owner, '/api/v1/shipments', {
      purchaseOrderId: po.body.data._id,
    });
    expect(shipment.status).toBe(201);
    const receive = await keyed(
      auth.owner,
      `/api/v1/procurement/purchase-orders/${po.body.data._id}/receive`,
      {
        version: po.body.data.version,
        items: [{ productId: ids.productId, quantityReceived: 2 }],
      }
    );
    expect(receive.status).toBe(201);

    expect(outside).not.toHaveBeenCalled();
    const all = await records()
      .find({ orgId: new mongoose.Types.ObjectId(String(req.body.data.orgId)) })
      .toArray();
    expect(all.map((r) => r.status)).toEqual([
      'COMPLETED',
      'COMPLETED',
      'COMPLETED',
      'COMPLETED',
      'COMPLETED',
    ]);
  });
});

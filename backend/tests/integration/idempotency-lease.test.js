// Purpose: H2 (audit A11). An Idempotency-Key left IN_PROGRESS by a crashed request holds a short lease: a retry before it ends gets 409, a retry after it takes the key over and runs once, and of two concurrent takeovers exactly one wins. Keys are scoped to the user as well as the org, and a reused key with a different body is a 422.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';

const PATH = '/api/v1/inventory/movements';
const PASSWORD = 'StrongPassword123!';

/** @type {import('express').Express} */
let app;
/** @type {{ owner: Record<string, string>, other: Record<string, string> }} */
let auth;
/** @type {{ orgId: string, ownerId: string }} */
let ids;
/** @type {Record<string, unknown>} */
let movement;

beforeEach(async () => {
  app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'Lease Org',
      name: 'Owner',
      email: `lease-${crypto.randomUUID()}@test.dev`,
      password: PASSWORD,
    });
  const owner = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const invite = await request(app)
    .post('/api/v1/rbac/invites')
    .set(owner)
    .send({ email: `im-${crypto.randomUUID()}@test.dev`, role: 'inventory_manager' });
  const accepted = await request(app)
    .post('/api/v1/auth/accept-invite')
    .send({ token: invite.body.data.inviteToken, name: 'IM', password: PASSWORD });
  auth = { owner, other: { Authorization: `Bearer ${accepted.body.data.accessToken}` } };
  ids = { orgId: reg.body.data.user.orgId, ownerId: reg.body.data.user.id };
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(owner)
    .send({
      code: 'WH-L',
      name: 'Lease Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 100,
    });
  const prod = await request(app)
    .post('/api/v1/products')
    .set(owner)
    .send({ sku: 'SKU-L', name: 'Lease Part', category: 'parts', unitCostPaise: 100 });
  movement = {
    type: 'receipt',
    warehouseId: wh.body.data._id,
    productId: prod.body.data._id,
    quantity: 3,
    unitCostPaise: 100,
  };
});

const movementCount = async () => (await request(app).get(PATH).set(auth.owner)).body.meta.total;

/** @param {Record<string, string>} who @param {string} key @param {Record<string, unknown>} [body] */
const post = (who, key, body = movement) =>
  request(app).post(PATH).set(who).set('Idempotency-Key', key).send(body);

/** The request hash the middleware stores: org, method, path and the body in a stable order. */
const requestHash = () => {
  const body = Object.keys(movement)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${JSON.stringify(movement[k])}`)
    .join(',');
  return crypto.createHash('sha256').update(`${ids.orgId}:POST:${PATH}:{${body}}`).digest('hex');
};

/**
 * What a request that crashed mid-flight leaves behind: the key taken, IN_PROGRESS, its lease
 * ending `leaseMs` from now (negative: already ended).
 * @param {string} key @param {number} leaseMs
 */
async function crashedRequest(key, leaseMs) {
  const leaseToken = crypto.randomUUID();
  const { insertedId } = await mongoose.connection.collection('httpidempotencyrecords').insertOne({
    orgId: new mongoose.Types.ObjectId(ids.orgId),
    userId: new mongoose.Types.ObjectId(ids.ownerId),
    key,
    method: 'POST',
    path: PATH,
    requestHash: requestHash(),
    status: 'IN_PROGRESS',
    statusCode: 200,
    responseBody: null,
    leaseToken,
    leaseExpiresAt: new Date(Date.now() + leaseMs),
    expiresAt: new Date(Date.now() + 86_400_000),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return { recordId: insertedId, leaseToken };
}

describe('Idempotency-Key lease (H2)', () => {
  it('a retry before the lease ends gets 409 with Retry-After, and nothing runs', async () => {
    await crashedRequest('lease-held', 60_000);
    const res = await post(auth.owner, 'lease-held');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('IDEMPOTENCY_IN_PROGRESS');
    const retryAfter = Number(res.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(await movementCount()).toBe(0);
  });

  it('a retry after the lease ends takes the key over, runs once, and later retries replay', async () => {
    await crashedRequest('lease-expired', -1);
    const res = await post(auth.owner, 'lease-expired');
    expect(res.status).toBe(201);
    const replay = await post(auth.owner, 'lease-expired');
    expect(replay.status).toBe(201);
    expect(replay.headers['x-idempotency-replayed']).toBe('true');
    expect(replay.body).toEqual(res.body);
    expect(await movementCount()).toBe(1);
  });

  it('of two concurrent takeovers of an expired key, exactly one runs', async () => {
    await crashedRequest('lease-race', -1);
    const results = await Promise.all([
      post(auth.owner, 'lease-race'),
      post(auth.owner, 'lease-race'),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);
    expect(await movementCount()).toBe(1);
  });
});

describe('Idempotency-Key scope (H2)', () => {
  it('the same key from two users of one org runs for each, and neither replays the other', async () => {
    const a = await post(auth.owner, 'shared-key');
    const b = await post(auth.other, 'shared-key');
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.headers['x-idempotency-replayed']).toBeUndefined();
    expect(b.body.data.movement._id).not.toBe(a.body.data.movement._id);
    expect(await movementCount()).toBe(2);
  });

  it('a reused key with a different body is a 422 that says so, and nothing runs', async () => {
    await post(auth.owner, 'reused-key');
    const res = await post(auth.owner, 'reused-key', { ...movement, quantity: 4 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_CONFLICT');
    expect(res.body.error.message).toMatch(/different request/i);
    expect(await movementCount()).toBe(1);
  });

  it('a record written before keys were per user is never replayed to anyone (review R10)', async () => {
    const records = mongoose.connection.collection('httpidempotencyrecords');
    const first = await post(auth.owner, 'legacy-key');
    expect(first.status).toBe(201);
    await records.updateOne({ key: 'legacy-key' }, { $unset: { userId: '', leaseToken: '' } });
    // Its owner cannot be known, so neither user is replayed another's response, and nothing
    // runs twice: the client is asked for a new key.
    for (const who of [auth.other, auth.owner]) {
      const res = await post(who, 'legacy-key');
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_CONFLICT');
      expect(res.headers['x-idempotency-replayed']).toBeUndefined();
    }
    expect(await movementCount()).toBe(1);
  });
});

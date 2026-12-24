// Purpose: H3 (audit A13). Shipment PATCH requires the version (409 on a mismatch, so concurrent edits have one winner) and refuses edits the current status does not allow (409 INVALID_STATE): nothing changes once delivered, and the origin is fixed once the goods have left.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { PurchaseOrder } from '../../src/modules/procurement/model.js';

/** @type {import('express').Express} */
let app;
/** @type {Record<string, string>} */
let auth;
/** @type {string} */
let shipmentId;

beforeEach(async () => {
  app = createApp({ config: loadConfig(process.env) });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'Ship Org',
      name: 'Owner',
      email: `ship-${crypto.randomUUID()}@test.dev`,
      password: 'StrongPassword123!',
    });
  auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const orgId = reg.body.data.user.orgId;
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(auth)
    .send({
      code: 'WH-U',
      name: 'Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 10,
    });
  const sup = await request(app)
    .post('/api/v1/suppliers')
    .set(auth)
    .send({
      code: 'SUP-U',
      name: 'Sup',
      category: 'parts',
      contact: { name: 'C', email: 'c@sup.test' },
      leadTimeDays: 5,
    });
  const po = await PurchaseOrder.create({
    orgId,
    poNumber: `PO-U-${crypto.randomUUID().slice(0, 6)}`,
    requisitionId: new mongoose.Types.ObjectId(),
    supplierId: sup.body.data._id,
    warehouseId: wh.body.data._id,
    expectedDeliveryDate: new Date(Date.now() + 5 * 86400000),
    items: [
      {
        productId: new mongoose.Types.ObjectId(),
        sku: 'SKU-U',
        name: 'Part',
        orderedQty: 5,
        receivedQty: 0,
        unitCostPaise: 100,
        lineTotalPaise: 500,
      },
    ],
    totalAmountPaise: 500,
    status: 'OPEN',
    createdBy: orgId,
    version: 1,
  });
  const shp = await request(app)
    .post('/api/v1/shipments')
    .set(auth)
    .send({ purchaseOrderId: String(po._id) });
  expect(shp.status).toBe(201);
  shipmentId = shp.body.data._id;
});

const current = async () =>
  (await request(app).get(`/api/v1/shipments/${shipmentId}`).set(auth)).body.data;
/** @param {Record<string, unknown>} body */
const patch = (body) => request(app).patch(`/api/v1/shipments/${shipmentId}`).set(auth).send(body);
/** @param {string} action */
const track = (action) =>
  request(app).post(`/api/v1/shipments/${shipmentId}/track`).set(auth).send({ action });

describe('shipment PATCH version (H3)', () => {
  it('without a version is a 400 naming the field, and nothing changes', async () => {
    const res = await patch({ destination: 'Mumbai Port' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body.error.details)).toContain('version');
    expect((await current()).destination).not.toBe('Mumbai Port');
  });

  it('two concurrent edits with the same version: one wins, the other is a 409', async () => {
    const { version } = await current();
    const results = await Promise.all([
      patch({ destination: 'Chennai Port', version }),
      patch({ destination: 'Kochi Port', version }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const loser = results.find((r) => r.status === 409);
    expect(loser?.body.error.code).toBe('CONFLICT');
    const after = await current();
    expect(after.version).toBe(version + 1);
    expect(results.find((r) => r.status === 200)?.body.data.destination).toBe(after.destination);
  });

  it('a stale version is a 409 CONFLICT', async () => {
    const { version } = await current();
    expect((await patch({ destination: 'Goa Port', version })).status).toBe(200);
    const stale = await patch({ destination: 'Surat Port', version });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('CONFLICT');
  });
});

describe('shipment edits by status (H3)', () => {
  it('before pickup every detail can change', async () => {
    const { version } = await current();
    const res = await patch({
      origin: 'Nashik Plant',
      destination: 'Pune Hub',
      distanceKm: 210,
      expectedDeliveryDate: new Date(Date.now() + 3 * 86400000).toISOString(),
      version,
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ origin: 'Nashik Plant', distanceKm: 210 });
  });

  it('in transit the origin is fixed; the destination can still change', async () => {
    expect((await track('advance')).body.data.status).toBe('IN_TRANSIT');
    const { version } = await current();
    const origin = await patch({ origin: 'Elsewhere', version });
    expect(origin.status).toBe(409);
    expect(origin.body.error.code).toBe('INVALID_STATE');
    expect(origin.body.error.details).toMatchObject({ status: 'IN_TRANSIT', fields: ['origin'] });
    expect((await patch({ destination: 'New Hub', version })).status).toBe(200);
  });

  it('out for delivery only the expected date can change', async () => {
    await track('advance');
    await track('advance');
    const { version, status } = await current();
    expect(status).toBe('OUT_FOR_DELIVERY');
    expect((await patch({ distanceKm: 999, version })).status).toBe(409);
    const date = new Date(Date.now() + 86400000).toISOString();
    expect((await patch({ expectedDeliveryDate: date, version })).status).toBe(200);
  });

  it('once delivered nothing can change, the expected date included', async () => {
    await track('deliver');
    const before = await current();
    const res = await patch({
      expectedDeliveryDate: new Date(Date.now() + 9 * 86400000).toISOString(),
      version: before.version,
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
    const after = await current();
    expect(after.expectedDeliveryDate).toBe(before.expectedDeliveryDate);
    expect(after.version).toBe(before.version);
  });

  it('a delivered shipment cannot be tracked again (an invalid transition)', async () => {
    await track('deliver');
    const res = await track('delay');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_TRANSITION');
  });
});

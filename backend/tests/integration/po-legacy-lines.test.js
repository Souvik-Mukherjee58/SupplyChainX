// Purpose: Purchase orders stored before PO lines had ids: unique-product lines still receive by product, repeated products are refused rather than guessed, and the line-id backfill makes them receivable without changing anything else.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import {
  backfillPurchaseOrderLineIds,
  runPoLineIdBackfill,
} from '../../scripts/migrations/backfillPoLineIds.js';

const PASSWORD = 'StrongPassword123!';
/** @type {import('express').Express} */
let app;
/** @type {{ owner: Record<string, string>, approver: Record<string, string> }} */
let auth;
/** @type {{ warehouseId: string, supplierId: string, p1: string, p2: string }} */
let ids;
const pos = () => mongoose.connection.collection('purchaseorders');

beforeEach(async () => {
  app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Legacy ${crypto.randomUUID()}`,
      name: 'Owner',
      email: `l-${crypto.randomUUID()}@test.dev`,
      password: PASSWORD,
    });
  const owner = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const invite = await request(app)
    .post('/api/v1/rbac/invites')
    .set(owner)
    .send({ email: `pm-${crypto.randomUUID()}@test.dev`, role: 'procurement_manager' });
  const pm = await request(app)
    .post('/api/v1/auth/accept-invite')
    .send({ token: invite.body.data.inviteToken, name: 'PM', password: PASSWORD });
  auth = { owner, approver: { Authorization: `Bearer ${pm.body.data.accessToken}` } };
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(owner)
    .send({
      code: 'WH-LEG',
      name: 'Legacy Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 1000,
    });
  const sup = await request(app)
    .post('/api/v1/suppliers')
    .set(owner)
    .send({
      code: 'SUP-LEG',
      name: 'Legacy Sup',
      category: 'parts',
      contact: { name: 'L', email: 'l@leg.test' },
      leadTimeDays: 2,
    });
  const product = async (/** @type {string} */ sku) =>
    (
      await request(app)
        .post('/api/v1/products')
        .set(owner)
        .send({ sku, name: sku, category: 'parts', unitCostPaise: 100 })
    ).body.data._id;
  ids = {
    warehouseId: wh.body.data._id,
    supplierId: sup.body.data._id,
    p1: await product('SKU-L1'),
    p2: await product('SKU-L2'),
  };
});

/**
 * A PO created through the API, then stripped of line ids, exactly as POs stored before line
 * ids existed look in the database.
 * @param {Array<{ productId: string, quantity: number, unitCostPaise: number }>} items
 */
async function legacyPo(items) {
  const req = await request(app)
    .post('/api/v1/procurement/requisitions')
    .set(auth.owner)
    .send({ warehouseId: ids.warehouseId, supplierId: ids.supplierId, submit: true, items });
  const approved = await request(app)
    .post(`/api/v1/procurement/requisitions/${req.body.data._id}/approve`)
    .set(auth.approver)
    .send({ version: req.body.data.version });
  const po = await request(app)
    .post(`/api/v1/procurement/requisitions/${approved.body.data._id}/convert-to-po`)
    .set(auth.approver)
    .send({
      version: approved.body.data.version,
      supplierId: ids.supplierId,
      expectedDeliveryDate: new Date(Date.now() + 86400000).toISOString(),
    });
  const _id = new mongoose.Types.ObjectId(String(po.body.data._id));
  await pos().updateOne({ _id }, { $unset: { 'items.$[]._id': '' } });
  const stored = await pos().findOne({ _id });
  expect(stored?.['items'].every((/** @type {any} */ l) => l._id === undefined)).toBe(true);
  return stored;
}

/** The PO without the fields the backfill may change. @param {any} doc */
function withoutLinesAndVersion(doc) {
  const copy = { ...doc };
  delete copy.items;
  delete copy.version;
  delete copy.updatedAt;
  return copy;
}

const receive = (/** @type {any} */ po, /** @type {any[]} */ items) =>
  request(app)
    .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
    .set(auth.owner)
    .send({ version: po.version, items });

describe('legacy purchase orders without line ids', () => {
  it('unique products still receive by product id and keep every line', async () => {
    const po = await legacyPo([
      { productId: ids.p1, quantity: 4, unitCostPaise: 100 },
      { productId: ids.p2, quantity: 2, unitCostPaise: 300 },
    ]);
    const res = await receive(po, [{ productId: ids.p1, quantityReceived: 4 }]);
    expect(res.status).toBe(201);
    const after = await pos().findOne({ _id: po?._id });
    expect(
      after?.['items'].map((/** @type {any} */ l) => [
        String(l.productId),
        l.orderedQty,
        l.receivedQty,
        l.unitCostPaise,
      ])
    ).toEqual([
      [ids.p1, 4, 4, 100],
      [ids.p2, 2, 0, 300],
    ]);
  });

  it('a repeated product is refused as ambiguous, never guessed, and nothing changes', async () => {
    const po = await legacyPo([
      { productId: ids.p1, quantity: 5, unitCostPaise: 100 },
      { productId: ids.p1, quantity: 3, unitCostPaise: 250 },
    ]);
    const res = await receive(po, [{ productId: ids.p1, quantityReceived: 2 }]);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('AMBIGUOUS_RECEIPT_LINE');
    expect(await pos().findOne({ _id: po?._id })).toEqual(po);
  });
});

describe('line-id backfill (scripts/migrations/backfillPoLineIds.js)', () => {
  it('a dry run reports what it would change and changes nothing', async () => {
    const po = await legacyPo([
      { productId: ids.p1, quantity: 5, unitCostPaise: 100 },
      { productId: ids.p1, quantity: 3, unitCostPaise: 250 },
    ]);
    const report = await runPoLineIdBackfill({ apply: false });
    expect(report).toMatchObject({ apply: false, candidates: 1, updated: 0, skippedStale: 0 });
    expect(await pos().findOne({ _id: po?._id })).toEqual(po);
  });

  it('applying gives each line its own id, keeps order and every field, bumps the version, and is idempotent', async () => {
    const po = await legacyPo([
      { productId: ids.p1, quantity: 5, unitCostPaise: 100 },
      { productId: ids.p1, quantity: 3, unitCostPaise: 250 },
    ]);
    const first = await runPoLineIdBackfill({ apply: true });
    expect(first).toMatchObject({ candidates: 1, updated: 1, skippedStale: 0 });

    const after = await pos().findOne({ _id: po?._id });
    const lineIds = after?.['items'].map((/** @type {any} */ l) => l._id);
    expect(lineIds.every((/** @type {any} */ id) => id instanceof mongoose.Types.ObjectId)).toBe(
      true
    );
    expect(String(lineIds[0])).not.toBe(String(lineIds[1]));
    const withoutIds = after?.['items'].map((/** @type {any} */ { _id, ...rest }) => rest);
    expect(withoutIds).toEqual(po?.['items']);
    expect(after?.['version']).toBe(po?.['version'] + 1);
    expect(withoutLinesAndVersion(after)).toEqual(withoutLinesAndVersion(po));

    expect(await runPoLineIdBackfill({ apply: true })).toMatchObject({ candidates: 0, updated: 0 });
  });

  it('after the backfill, repeated-product lines receive independently by line id', async () => {
    const po = await legacyPo([
      { productId: ids.p1, quantity: 5, unitCostPaise: 100 },
      { productId: ids.p1, quantity: 3, unitCostPaise: 250 },
    ]);
    await runPoLineIdBackfill({ apply: true });
    const migrated = await pos().findOne({ _id: po?._id });
    const res = await receive(migrated, [
      { lineId: String(migrated?.['items'][1]._id), quantityReceived: 3 },
    ]);
    expect(res.status).toBe(201);
    const after = await pos().findOne({ _id: po?._id });
    expect(after?.['items'].map((/** @type {any} */ l) => l.receivedQty)).toEqual([0, 3]);
  });

  it('a PO changed since it was read is skipped, not overwritten', async () => {
    const po = await legacyPo([
      { productId: ids.p1, quantity: 4, unitCostPaise: 100 },
      { productId: ids.p2, quantity: 2, unitCostPaise: 300 },
    ]);
    // A receipt lands between the backfill reading the PO and writing it.
    const receipt = await receive(po, [{ productId: ids.p2, quantityReceived: 1 }]);
    expect(receipt.status).toBe(201);
    const afterReceipt = await pos().findOne({ _id: po?._id });
    expect(await backfillPurchaseOrderLineIds(/** @type {any} */ (po))).toBe(false);
    expect(await pos().findOne({ _id: po?._id })).toEqual(afterReceipt);
  });

  it('lines that already have ids keep them', async () => {
    const po = await legacyPo([
      { productId: ids.p1, quantity: 4, unitCostPaise: 100 },
      { productId: ids.p2, quantity: 2, unitCostPaise: 300 },
    ]);
    const kept = new mongoose.Types.ObjectId();
    await pos().updateOne({ _id: po?._id }, { $set: { 'items.0._id': kept } });
    await runPoLineIdBackfill({ apply: true });
    const after = await pos().findOne({ _id: po?._id });
    expect(String(after?.['items'][0]._id)).toBe(String(kept));
    expect(after?.['items'][1]._id).toBeInstanceOf(mongoose.Types.ObjectId);
  });
});

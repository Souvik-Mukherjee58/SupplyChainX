// Purpose: A purchase order may order the same product on two lines (different quantity or price); receiving must keep every line and its own quantities and values.
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';

/** @type {import('express').Express} */
let app;
/** @type {{ owner: Record<string, string>, approver: Record<string, string> }} */
let auth;
/** @type {{ productId: string, warehouseId: string, supplierId: string }} */
let ids;

beforeEach(async () => {
  app = createApp({ config: loadConfig(process.env) });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'Dup Lines Org',
      name: 'Owner',
      email: `dup-${Date.now()}@test.dev`,
      password: 'StrongPassword123!',
    });
  const owner = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const invite = await request(app)
    .post('/api/v1/rbac/invites')
    .set(owner)
    .send({ email: `pm-dup-${Date.now()}@test.dev`, role: 'procurement_manager' });
  const accepted = await request(app).post('/api/v1/auth/accept-invite').send({
    token: invite.body.data.inviteToken,
    name: 'Approver',
    password: 'StrongPassword123!',
  });
  auth = { owner, approver: { Authorization: `Bearer ${accepted.body.data.accessToken}` } };

  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(owner)
    .send({
      code: 'WH-DUP',
      name: 'Dup Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 1000,
    });
  const sup = await request(app)
    .post('/api/v1/suppliers')
    .set(owner)
    .send({
      code: 'SUP-DUP',
      name: 'Dup Supplier',
      category: 'parts',
      contact: { name: 'D', email: 'd@dup.test' },
      leadTimeDays: 3,
    });
  const prod = await request(app)
    .post('/api/v1/products')
    .set(owner)
    .send({ sku: 'SKU-DUP', name: 'Bolt', category: 'parts', unitCostPaise: 100 });
  ids = {
    productId: prod.body.data._id,
    warehouseId: wh.body.data._id,
    supplierId: sup.body.data._id,
  };
});

/** Requisition with the same product on two lines: 5 at 100 paise and 3 at 250 paise. */
async function poWithDuplicateLines() {
  const req = await request(app)
    .post('/api/v1/procurement/requisitions')
    .set(auth.owner)
    .send({
      warehouseId: ids.warehouseId,
      supplierId: ids.supplierId,
      submit: true,
      items: [
        { productId: ids.productId, quantity: 5, unitCostPaise: 100 },
        { productId: ids.productId, quantity: 3, unitCostPaise: 250 },
      ],
    });
  expect(req.status).toBe(201);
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
      expectedDeliveryDate: new Date(Date.now() + 5 * 86400000).toISOString(),
    });
  expect(po.status).toBe(201);
  expect(po.body.data.items).toHaveLength(2);
  return po.body.data;
}

const getPo = async (/** @type {string} */ id) =>
  (await request(app).get(`/api/v1/procurement/purchase-orders/${id}`).set(auth.owner)).body.data;

const balance = async () =>
  (
    await request(app)
      .get('/api/v1/inventory/balances')
      .query({ productId: ids.productId, warehouseId: ids.warehouseId })
      .set(auth.owner)
  ).body.data[0];

describe('purchase orders with the same product on two lines', () => {
  it('receiving by product id alone is refused as ambiguous, and never drops a line', async () => {
    const po = await poWithDuplicateLines();
    const res = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
      .set(auth.owner)
      .send({ version: po.version, items: [{ productId: ids.productId, quantityReceived: 2 }] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('AMBIGUOUS_RECEIPT_LINE');

    const after = await getPo(po._id);
    expect(after.items).toHaveLength(2);
    expect(after.items.map((/** @type {any} */ i) => i.receivedQty)).toEqual([0, 0]);
    expect(await balance()).toBeUndefined(); // no stock moved
  });

  it('each line has a stable id, and receiving one line leaves the other untouched', async () => {
    const po = await poWithDuplicateLines();
    const [lineA, lineB] = po.items;
    expect(lineA._id).toBeTruthy();
    expect(lineB._id).toBeTruthy();
    expect(lineA._id).not.toBe(lineB._id);

    const first = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
      .set(auth.owner)
      .send({ version: po.version, items: [{ lineId: lineB._id, quantityReceived: 3 }] });
    expect(first.status).toBe(201);

    const mid = await getPo(po._id);
    expect(mid.status).toBe('PARTIALLY_RECEIVED');
    expect(mid.items).toEqual([
      expect.objectContaining({
        _id: lineA._id,
        orderedQty: 5,
        receivedQty: 0,
        unitCostPaise: 100,
        lineTotalPaise: 500,
      }),
      expect.objectContaining({
        _id: lineB._id,
        orderedQty: 3,
        receivedQty: 3,
        unitCostPaise: 250,
        lineTotalPaise: 750,
      }),
    ]);

    const second = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
      .set(auth.owner)
      .send({ version: mid.version, items: [{ lineId: lineA._id, quantityReceived: 5 }] });
    expect(second.status).toBe(201);
    const done = await getPo(po._id);
    expect(done.status).toBe('RECEIVED');
    expect(done.items.map((/** @type {any} */ i) => i.receivedQty)).toEqual([5, 3]);

    // 3 at 250 + 5 at 100 = 1250 paise for 8 units: each line was valued at its own price.
    const bal = await balance();
    expect(bal.quantity).toBe(8);
    expect(bal.totalValuePaise).toBe(1250);
  });

  it('over-receiving one line is refused even though the other line has room', async () => {
    const po = await poWithDuplicateLines();
    const res = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
      .set(auth.owner)
      .send({ version: po.version, items: [{ lineId: po.items[1]._id, quantityReceived: 4 }] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('OVER_RECEIPT');
  });

  it('an unknown line id is refused', async () => {
    const po = await poWithDuplicateLines();
    const res = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
      .set(auth.owner)
      .send({
        version: po.version,
        items: [{ lineId: '64b0000000000000000000aa', quantityReceived: 1 }],
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_RECEIPT_ITEM');
  });
});

describe('purchase orders with distinct products', () => {
  it('still receive by product id, as before', async () => {
    const req = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set(auth.owner)
      .send({
        warehouseId: ids.warehouseId,
        supplierId: ids.supplierId,
        submit: true,
        items: [{ productId: ids.productId, quantity: 4, unitCostPaise: 100 }],
      });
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
    const res = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po.body.data._id}/receive`)
      .set(auth.owner)
      .send({
        version: po.body.data.version,
        items: [{ productId: ids.productId, quantityReceived: 4 }],
      });
    expect(res.status).toBe(201);
    expect((await getPo(po.body.data._id)).status).toBe('RECEIVED');
  });
});

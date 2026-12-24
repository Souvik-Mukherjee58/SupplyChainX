// Purpose: Audit A10. A warehouse, product or supplier still holding stock or referenced by an open order cannot be deleted (409 IN_USE), so stock never disappears from lists while staying in totals and an open PO never becomes unreceivable; an unreferenced one still deletes.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { PurchaseOrder } from '../../../src/modules/procurement/model.js';

/** @type {import('express').Express} */
let app;
/** @type {{ orgId: string, auth: Record<string, string> }} */
let o;

beforeEach(async () => {
  app = createApp({ config: loadConfig(process.env) });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `A10 ${crypto.randomUUID()}`,
      name: 'Owner',
      email: `a10-${crypto.randomUUID()}@test.dev`,
      password: 'StrongPassword123!',
    });
  o = {
    orgId: reg.body.data.user.orgId,
    auth: { Authorization: `Bearer ${reg.body.data.accessToken}` },
  };
});

const warehouse = async (/** @type {string} */ code) =>
  (
    await request(app)
      .post('/api/v1/warehouses')
      .set(o.auth)
      .send({ code, name: code, location: { city: 'Pune', country: 'IN' }, capacityUnits: 1000 })
  ).body.data._id;
const product = async (/** @type {string} */ sku) =>
  (
    await request(app)
      .post('/api/v1/products')
      .set(o.auth)
      .send({ sku, name: sku, category: 'parts', unitCostPaise: 100 })
  ).body.data._id;
const supplier = async (/** @type {string} */ code) =>
  (
    await request(app)
      .post('/api/v1/suppliers')
      .set(o.auth)
      .send({
        code,
        name: code,
        category: 'parts',
        contact: { name: 'C', email: `${code}@s.test` },
      })
  ).body.data._id;

const expectInUse = (/** @type {request.Response} */ res) => {
  expect(res.status).toBe(409);
  expect(res.body.error.code).toBe('IN_USE');
};

describe('deleting what is still in use (A10)', () => {
  it('a warehouse or product holding stock is refused, and both remain', async () => {
    const wh = await warehouse('WH-STOCK');
    const pr = await product('SKU-STOCK');
    await request(app)
      .post('/api/v1/inventory/movements')
      .set(o.auth)
      .send({ type: 'receipt', productId: pr, warehouseId: wh, quantity: 5, unitCostPaise: 100 });
    expectInUse(await request(app).delete(`/api/v1/warehouses/${wh}`).set(o.auth));
    expectInUse(await request(app).delete(`/api/v1/products/${pr}`).set(o.auth));
    expect((await request(app).get(`/api/v1/warehouses/${wh}`).set(o.auth)).status).toBe(200);
  });

  it('a product on an open requisition is refused', async () => {
    const wh = await warehouse('WH-REQ');
    const pr = await product('SKU-REQ');
    const req = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set(o.auth)
      .send({ warehouseId: wh, items: [{ productId: pr, quantity: 3 }] });
    expect(req.status).toBe(201);
    expectInUse(await request(app).delete(`/api/v1/products/${pr}`).set(o.auth));
  });

  it('a supplier, warehouse or product on an open purchase order is refused', async () => {
    const wh = await warehouse('WH-PO');
    const pr = await product('SKU-PO');
    const sup = await supplier('SUP-PO');
    await PurchaseOrder.create({
      orgId: o.orgId,
      poNumber: `PO-A10-${crypto.randomUUID().slice(0, 6)}`,
      requisitionId: new mongoose.Types.ObjectId(),
      supplierId: sup,
      warehouseId: wh,
      expectedDeliveryDate: new Date(),
      items: [
        {
          productId: pr,
          sku: 'SKU-PO',
          name: 'p',
          orderedQty: 4,
          receivedQty: 0,
          unitCostPaise: 100,
          lineTotalPaise: 400,
        },
      ],
      totalAmountPaise: 400,
      status: 'OPEN',
      createdBy: new mongoose.Types.ObjectId(),
      version: 1,
    });
    expectInUse(await request(app).delete(`/api/v1/suppliers/${sup}`).set(o.auth));
    expectInUse(await request(app).delete(`/api/v1/warehouses/${wh}`).set(o.auth));
    expectInUse(await request(app).delete(`/api/v1/products/${pr}`).set(o.auth));
  });

  it('an unreferenced warehouse, product and supplier still delete', async () => {
    expect(
      (
        await request(app)
          .delete(`/api/v1/warehouses/${await warehouse('WH-FREE')}`)
          .set(o.auth)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .delete(`/api/v1/products/${await product('SKU-FREE')}`)
          .set(o.auth)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .delete(`/api/v1/suppliers/${await supplier('SUP-FREE')}`)
          .set(o.auth)
      ).status
    ).toBe(200);
  });
});

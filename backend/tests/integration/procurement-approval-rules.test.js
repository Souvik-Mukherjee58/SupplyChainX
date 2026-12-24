// Purpose: Procurement rules: neither the requester nor the submitter approves a requisition, auto-reorders honour the product's preferred supplier, and stock already on order is not ordered again.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { PurchaseOrder, Requisition } from '../../src/modules/procurement/model.js';
import { OutboxEvent } from '../../src/queues/models.js';
import { createWorkflowHandlers } from '../../src/queues/workerHandlers.js';
import { processWorkerJob } from '../../src/queues/workerJobs.js';

const PASSWORD = 'StrongPassword123!';
/** ML unreachable: the reorder uses its deterministic history-based estimate. */
const mlDown = /** @type {any} */ (
  async () => {
    throw new Error('connect ECONNREFUSED');
  }
);

/** @type {import('express').Express} */
let app;
/** @type {ReturnType<typeof loadConfig>} */
let config;
/** @type {{ owner: Record<string, string>, pm1: Record<string, string>, pm2: Record<string, string> }} */
let auth;
let orgId = '';

/** @param {string} role */
async function member(role) {
  const invite = await request(app)
    .post('/api/v1/rbac/invites')
    .set(auth.owner)
    .send({ email: `${role}-${crypto.randomUUID()}@test.dev`, role });
  const accepted = await request(app)
    .post('/api/v1/auth/accept-invite')
    .send({ token: invite.body.data.inviteToken, name: role, password: PASSWORD });
  return { Authorization: `Bearer ${accepted.body.data.accessToken}` };
}

beforeEach(async () => {
  config = loadConfig(process.env);
  app = createApp({ config, authRateLimitMax: 1000 });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Rules ${crypto.randomUUID()}`,
      name: 'Owner',
      email: `o-${crypto.randomUUID()}@test.dev`,
      password: PASSWORD,
    });
  orgId = reg.body.data.user.orgId;
  auth = { owner: { Authorization: `Bearer ${reg.body.data.accessToken}` }, pm1: {}, pm2: {} };
  auth.pm1 = await member('procurement_manager');
  auth.pm2 = await member('procurement_manager');
});

/** @param {{ code: string, onTime: number, total: number, leadTimeDays?: number }} s */
async function supplier({ code, onTime, total, leadTimeDays = 2 }) {
  const res = await request(app)
    .post('/api/v1/suppliers')
    .set(auth.owner)
    .send({
      code,
      name: code,
      category: 'parts',
      contact: { name: 'C', email: `${code.toLowerCase()}@s.test` },
      leadTimeDays,
    });
  const { Supplier } = await import('../../src/modules/suppliers/model.js');
  await Supplier.updateOne(
    { _id: res.body.data._id },
    { $set: { totalDeliveries: total, onTimeDeliveries: onTime } }
  );
  return res.body.data._id;
}

async function warehouseAndProduct(/** @type {Record<string, unknown>} */ productExtra = {}) {
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(auth.owner)
    .send({
      code: `WH-${crypto.randomUUID().slice(0, 6)}`,
      name: 'Rules Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 1000,
    });
  const prod = await request(app)
    .post('/api/v1/products')
    .set(auth.owner)
    .send({
      sku: `SKU-${crypto.randomUUID().slice(0, 6)}`,
      name: 'Ruled Part',
      category: 'parts',
      unitCostPaise: 100,
      reorderPoint: 10,
      safetyStock: 5,
      ...productExtra,
    });
  expect(prod.status).toBe(201);
  return { warehouseId: wh.body.data._id, productId: prod.body.data._id };
}

/**
 * A closed past purchase order of the product from the supplier: since F4 an auto-reorder only
 * picks a supplier linked to the product (preferred, or supplied it before). Closed, so it is not
 * stock on order.
 * @param {{ warehouseId: string, productId: string }} ids
 * @param {string} supplierId
 */
async function suppliedBefore(ids, supplierId) {
  await PurchaseOrder.create({
    orgId,
    poNumber: `PO-PAST-${crypto.randomUUID().slice(0, 8)}`,
    requisitionId: new mongoose.Types.ObjectId(),
    supplierId,
    warehouseId: ids.warehouseId,
    expectedDeliveryDate: new Date(),
    items: [
      {
        productId: ids.productId,
        sku: 'PAST',
        name: 'Past line',
        orderedQty: 1,
        receivedQty: 1,
        unitCostPaise: 100,
        lineTotalPaise: 100,
      },
    ],
    totalAmountPaise: 100,
    status: 'CLOSED',
    createdBy: orgId,
    version: 1,
  });
}

/** Bring stock to 7 (below the reorder point of 10) and run the low-stock job the worker would run. */
async function lowStockReorder(/** @type {{ warehouseId: string, productId: string }} */ ids) {
  await request(app)
    .post('/api/v1/inventory/movements')
    .set(auth.owner)
    .send({ type: 'receipt', ...ids, quantity: 12 });
  await request(app)
    .post('/api/v1/inventory/movements')
    .set(auth.owner)
    .send({ type: 'issue', ...ids, quantity: 5 });
  const event = await OutboxEvent.findOne({
    orgId,
    eventType: 'inventory.low_stock',
    'payload.productId': ids.productId,
  }).lean();
  expect(event).toBeTruthy();
  const job = /** @type {any} */ ({
    id: `job-${String(event?._id)}`,
    name: 'inventory.low_stock',
    attemptsMade: 0,
    opts: {},
    data: {
      outboxEventId: String(event?._id),
      orgId,
      eventKey: event?.eventKey,
      payload: event?.payload,
    },
  });
  const outcome = await processWorkerJob({
    job,
    registry: createWorkflowHandlers({ config, fetchImpl: mlDown }),
  });
  return {
    outcome,
    requisition: await Requisition.findOne({
      orgId,
      source: 'auto_reorder',
      warehouseId: ids.warehouseId,
    }).lean(),
  };
}

/** An approved PO for `quantity` of the product, created through the API. */
async function openPo(
  /** @type {{ warehouseId: string, productId: string }} */ ids,
  /** @type {string} */ supplierId,
  /** @type {number} */ quantity
) {
  const req = await request(app)
    .post('/api/v1/procurement/requisitions')
    .set(auth.owner)
    .send({
      warehouseId: ids.warehouseId,
      supplierId,
      submit: true,
      items: [{ productId: ids.productId, quantity }],
    });
  const approved = await request(app)
    .post(`/api/v1/procurement/requisitions/${req.body.data._id}/approve`)
    .set(auth.pm1)
    .send({ version: req.body.data.version });
  const po = await request(app)
    .post(`/api/v1/procurement/requisitions/${approved.body.data._id}/convert-to-po`)
    .set(auth.pm1)
    .send({
      version: approved.body.data.version,
      supplierId,
      expectedDeliveryDate: new Date(Date.now() + 86400000).toISOString(),
    });
  expect(po.status).toBe(201);
}

describe('separation of duties', () => {
  it('the user who submitted a requisition cannot approve it; a third user can', async () => {
    const ids = await warehouseAndProduct();
    const draft = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set(auth.owner)
      .send({ warehouseId: ids.warehouseId, items: [{ productId: ids.productId, quantity: 3 }] });
    const submitted = await request(app)
      .post(`/api/v1/procurement/requisitions/${draft.body.data._id}/submit`)
      .set(auth.pm1)
      .send({ version: draft.body.data.version });
    expect(submitted.status).toBe(200);

    const bySubmitter = await request(app)
      .post(`/api/v1/procurement/requisitions/${draft.body.data._id}/approve`)
      .set(auth.pm1)
      .send({ version: submitted.body.data.version });
    expect(bySubmitter.status).toBe(403);
    expect(bySubmitter.body.error.code).toBe('SELF_APPROVAL_FORBIDDEN');

    const byOther = await request(app)
      .post(`/api/v1/procurement/requisitions/${draft.body.data._id}/approve`)
      .set(auth.pm2)
      .send({ version: submitted.body.data.version });
    expect(byOther.status).toBe(200);
  });

  it('the requester still cannot approve their own requisition', async () => {
    const ids = await warehouseAndProduct();
    const req = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set(auth.pm1)
      .send({
        warehouseId: ids.warehouseId,
        submit: true,
        items: [{ productId: ids.productId, quantity: 3 }],
      });
    const res = await request(app)
      .post(`/api/v1/procurement/requisitions/${req.body.data._id}/approve`)
      .set(auth.pm1)
      .send({ version: req.body.data.version });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SELF_APPROVAL_FORBIDDEN');
  });

  it('whoever submits an automatic reorder cannot approve it', async () => {
    await supplier({ code: 'SUP-AUTO', onTime: 9, total: 10 });
    const ids = await warehouseAndProduct();
    const { requisition } = await lowStockReorder(ids);
    expect(requisition?.status).toBe('DRAFT');
    const submitted = await request(app)
      .post(`/api/v1/procurement/requisitions/${requisition?._id}/submit`)
      .set(auth.pm1)
      .send({ version: requisition?.version });
    const res = await request(app)
      .post(`/api/v1/procurement/requisitions/${requisition?._id}/approve`)
      .set(auth.pm1)
      .send({ version: submitted.body.data.version });
    expect(res.status).toBe(403);
  });
});

describe('preferred supplier', () => {
  it("an auto-reorder goes to the product's preferred supplier even when another ranks higher", async () => {
    const preferred = await supplier({ code: 'SUP-PREF', onTime: 5, total: 10 });
    await supplier({ code: 'SUP-BEST', onTime: 10, total: 10 });
    const ids = await warehouseAndProduct({ preferredSupplierId: preferred });
    const { requisition } = await lowStockReorder(ids);
    expect(String(requisition?.supplierId)).toBe(preferred);
  });

  it('falls back to the best-ranked active supplier when the preferred one is inactive', async () => {
    const preferred = await supplier({ code: 'SUP-GONE', onTime: 5, total: 10 });
    const best = await supplier({ code: 'SUP-TOP', onTime: 10, total: 10 });
    const ids = await warehouseAndProduct({ preferredSupplierId: preferred });
    await suppliedBefore(ids, best);
    const { Supplier } = await import('../../src/modules/suppliers/model.js');
    await Supplier.updateOne({ _id: preferred }, { $set: { isActive: false } });
    const { requisition } = await lowStockReorder(ids);
    expect(String(requisition?.supplierId)).toBe(best);
  });
});

describe('stock already on order', () => {
  it('reduces the suggested quantity by what open purchase orders will still deliver', async () => {
    const sup = await supplier({ code: 'SUP-ORD', onTime: 9, total: 10 });
    // Both products are linked to the same supplier, so both reorders use its lead time.
    const baseIds = await warehouseAndProduct();
    await suppliedBefore(baseIds, sup);
    const withoutPo = await lowStockReorder(baseIds);
    const baseQty = withoutPo.requisition?.items[0]?.quantity ?? 0;
    expect(baseQty).toBeGreaterThan(3);

    const ids = await warehouseAndProduct();
    await openPo(ids, sup, 3);
    const withPo = await lowStockReorder(ids);
    expect(withPo.requisition?.items[0]?.quantity).toBe(baseQty - 3);
  });

  it('does not reorder at all when stock on order already covers the need', async () => {
    const sup = await supplier({ code: 'SUP-COV', onTime: 9, total: 10 });
    const ids = await warehouseAndProduct();
    await openPo(ids, sup, 500);
    const { outcome, requisition } = await lowStockReorder(ids);
    expect(requisition).toBeNull();
    expect(outcome).toMatchObject({
      result: { skipped: true, reason: 'covered_by_stock_on_order' },
    });
  });

  it('an approved but not yet converted requisition also counts as on order', async () => {
    await supplier({ code: 'SUP-APR', onTime: 9, total: 10 });
    const ids = await warehouseAndProduct();
    const req = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set(auth.owner)
      .send({
        warehouseId: ids.warehouseId,
        submit: true,
        items: [{ productId: ids.productId, quantity: 500 }],
      });
    await request(app)
      .post(`/api/v1/procurement/requisitions/${req.body.data._id}/approve`)
      .set(auth.pm1)
      .send({ version: req.body.data.version });
    const { requisition } = await lowStockReorder(ids);
    expect(requisition).toBeNull();
  });
});

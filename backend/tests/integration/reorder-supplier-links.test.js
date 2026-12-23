// Purpose: F4 tail. An auto-reorder only picks a supplier that is linked to the product: its preferred supplier, or one that has supplied it before (a purchase order with the product). With neither, the draft has no supplier and the notification asks for one to be assigned, instead of picking an unrelated supplier that happens to rank highest.
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Notification } from '../../src/modules/notifications/model.js';
import { PurchaseOrder, Requisition } from '../../src/modules/procurement/model.js';
import { Supplier } from '../../src/modules/suppliers/model.js';
import { dispatchOutboxEvents } from '../../src/queues/outboxDispatcher.js';
import { createWorkflowHandlers } from '../../src/queues/workerHandlers.js';
import { processWorkerJob } from '../../src/queues/workerJobs.js';

/** ML is unavailable, so the reorder uses its history fallback; supplier choice is under test. */
const mlDown = /** @type {any} */ (async () => new Response('{}', { status: 503 }));

function recordingQueue() {
  /** @type {any[]} */
  const jobs = [];
  return {
    jobs,
    async add(/** @type {string} */ name, /** @type {any} */ data, /** @type {any} */ opts) {
      jobs.push({ id: opts.jobId, name, data, attemptsMade: 0, opts: { attempts: 1 } });
      return {};
    },
  };
}

/**
 * @param {{ orgId: string, code: string, name: string, onTime: number }} params
 */
const supplier = ({ orgId, code, name, onTime }) =>
  Supplier.create({
    orgId,
    code,
    name,
    category: 'hardware',
    contact: { name: 'C', email: `${code.toLowerCase()}@sup.test` },
    leadTimeDays: 7,
    totalDeliveries: 20,
    onTimeDeliveries: onTime,
  });

/**
 * A past purchase order of the product from the supplier: the supplier has supplied it before.
 * @param {{ orgId: string, supplierId: unknown, warehouseId: string, productId: string, createdBy: string }} p
 */
const pastPurchaseOrder = (p) =>
  PurchaseOrder.create({
    orgId: p.orgId,
    poNumber: `PO-HIST-${Math.random().toString(36).slice(2, 8)}`,
    requisitionId: new mongoose.Types.ObjectId(),
    supplierId: p.supplierId,
    warehouseId: p.warehouseId,
    expectedDeliveryDate: new Date(),
    items: [
      {
        productId: p.productId,
        sku: 'SKU-F4',
        name: 'Valve',
        orderedQty: 5,
        receivedQty: 5,
        unitCostPaise: 100,
        lineTotalPaise: 500,
      },
    ],
    totalAmountPaise: 500,
    status: 'CLOSED',
    createdBy: p.createdBy,
    version: 1,
  });

/**
 * An org with a product that goes below its reorder point; `link` sets up the suppliers.
 * @param {(ctx: { orgId: string, warehouseId: string, productId: string, userId: string, auth: Record<string, string>, app: import('express').Express }) => Promise<void>} link
 */
async function lowStockReorder(link) {
  const config = loadConfig(process.env);
  const app = createApp({ config });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'F4 Org',
      name: 'Owner',
      email: `f4-${Date.now()}-${Math.random()}@test.dev`,
      password: 'StrongPassword123!',
    });
  const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const orgId = reg.body.data.user.orgId;
  const userId = reg.body.data.user.id;
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(auth)
    .send({
      code: 'WH-F4',
      name: 'Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 500,
    });
  const prod = await request(app)
    .post('/api/v1/products')
    .set(auth)
    .send({
      sku: 'SKU-F4',
      name: 'Valve',
      category: 'hardware',
      unitCostPaise: 100,
      reorderPoint: 10,
      safetyStock: 5,
    });
  const ctx = {
    orgId,
    warehouseId: wh.body.data._id,
    productId: prod.body.data._id,
    userId,
    auth,
    app,
  };
  await link(ctx);
  const ids = { warehouseId: ctx.warehouseId, productId: ctx.productId };
  await request(app)
    .post('/api/v1/inventory/movements')
    .set(auth)
    .send({ type: 'receipt', ...ids, quantity: 12 });
  await request(app)
    .post('/api/v1/inventory/movements')
    .set(auth)
    .send({ type: 'issue', ...ids, quantity: 5 });

  const registry = createWorkflowHandlers({ config, fetchImpl: mlDown });
  const queue = recordingQueue();
  await dispatchOutboxEvents({ queue, limit: 100 });
  for (const job of queue.jobs.filter((j) => j.name === 'inventory.low_stock')) {
    await processWorkerJob({ job, registry });
  }
  const draft = await Requisition.findOne({ orgId, source: 'auto_reorder' }).lean();
  const note = await Notification.findOne({ orgId, type: 'low_stock_reorder' }).lean();
  return { draft, note, ctx };
}

describe('auto-reorder supplier must be linked to the product (F4)', () => {
  it('without a preferred supplier, picks only among suppliers that supplied the product before', async () => {
    /** @type {any} */
    let past;
    const { draft } = await lowStockReorder(async (ctx) => {
      // The unrelated supplier ranks higher on time, but has never supplied this product.
      await supplier({
        orgId: ctx.orgId,
        code: 'SUP-UNREL',
        name: 'Unrelated Best Co',
        onTime: 20,
      });
      past = await supplier({
        orgId: ctx.orgId,
        code: 'SUP-PAST',
        name: 'Past Supplier Ltd',
        onTime: 12,
      });
      await pastPurchaseOrder({ ...ctx, supplierId: past._id, createdBy: ctx.userId });
    });
    expect(String(draft?.supplierId)).toBe(String(past._id));
    expect(draft?.notes).toContain('Past Supplier Ltd');
  });

  it('with no linked supplier at all, drafts without a supplier and the notification says to assign one', async () => {
    const { draft, note } = await lowStockReorder(async (ctx) => {
      await supplier({
        orgId: ctx.orgId,
        code: 'SUP-UNREL',
        name: 'Unrelated Best Co',
        onTime: 20,
      });
    });
    expect(draft).toBeTruthy();
    expect(draft?.supplierId ?? null).toBeNull();
    expect(draft?.notes).toMatch(/no supplier is linked to this product/i);
    expect(note?.message).toMatch(/assign a supplier/i);
  });

  it('the preferred supplier still wins when set and active', async () => {
    /** @type {any} */
    let preferred;
    const { draft } = await lowStockReorder(async (ctx) => {
      await supplier({
        orgId: ctx.orgId,
        code: 'SUP-UNREL',
        name: 'Unrelated Best Co',
        onTime: 20,
      });
      preferred = await supplier({
        orgId: ctx.orgId,
        code: 'SUP-PREF',
        name: 'Preferred Co',
        onTime: 5,
      });
      const res = await request(ctx.app)
        .patch(`/api/v1/products/${ctx.productId}`)
        .set(ctx.auth)
        .send({ preferredSupplierId: String(preferred._id) });
      expect(res.status).toBeLessThan(300);
    });
    expect(String(draft?.supplierId)).toBe(String(preferred._id));
  });
});

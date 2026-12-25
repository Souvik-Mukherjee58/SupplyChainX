// Purpose: J3 / review R5. The supplier written on an automatic draft and the lead time its quantity was computed from always belong to the same supplier: if the preferred supplier changes between the prepare step (outside the transaction) and the transaction, the prepared forecast is not used.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Product } from '../../src/modules/products/model.js';
import { Requisition } from '../../src/modules/procurement/model.js';
import { Supplier } from '../../src/modules/suppliers/model.js';
import { OutboxEvent } from '../../src/queues/models.js';
import { withTransaction } from '../../src/utils/transactions.js';
import {
  prepareLowStockReorder,
  processLowStockReorder,
} from '../../src/workflows/reorderWorkflow.js';

describe('reorder supplier consistency (R5)', () => {
  it('a supplier change after prepare: the draft and its lead time use the new supplier', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config, authRateLimitMax: 1000 });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'R5 Org',
        name: 'Owner',
        email: `r5-${Date.now()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const orgId = reg.body.data.user.orgId;
    const mk = (/** @type {string} */ code, /** @type {number} */ lead) =>
      Supplier.create({
        orgId,
        code,
        name: code,
        category: 'parts',
        contact: { name: 'C', email: `${code}@s.test` },
        leadTimeDays: lead,
      });
    const [a, b] = await Promise.all([mk('SUP-A', 5), mk('SUP-B', 20)]);
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({
        code: 'WH-R5',
        name: 'Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 100,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set(auth)
      .send({
        sku: 'SKU-R5',
        name: 'Part',
        category: 'parts',
        unitCostPaise: 100,
        reorderPoint: 10,
        preferredSupplierId: String(a._id),
      });
    const ids = { warehouseId: wh.body.data._id, productId: prod.body.data._id };
    await request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .send({ type: 'receipt', ...ids, quantity: 12 });
    await request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .send({ type: 'issue', ...ids, quantity: 5 });
    const event = await OutboxEvent.findOne({ orgId, eventType: 'inventory.low_stock' }).lean();
    const payload = /** @type {any} */ (event?.payload);

    const prepared = await prepareLowStockReorder({
      payload,
      config,
      fetchImpl: /** @type {any} */ (async () => new Response('{}', { status: 503 })),
    });
    expect(prepared?.inputs.leadTimeDays).toBe(5);
    await Product.updateOne({ _id: ids.productId }, { $set: { preferredSupplierId: b._id } });

    await withTransaction((session) =>
      processLowStockReorder({
        payload,
        eventKey: String(event?.eventKey),
        prepared,
        config,
        session,
      })
    );
    const req = await Requisition.findOne({ orgId, source: 'auto_reorder' }).lean();
    expect(String(req?.supplierId)).toBe(String(b._id));
    expect(req?.reorderPlan).toMatchObject({ leadTimeDays: 20, protectionDays: 27 });
  });
});

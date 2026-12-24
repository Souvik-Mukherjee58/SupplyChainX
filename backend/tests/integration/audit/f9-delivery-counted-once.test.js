// Purpose: J5 / audit-1 F9. A purchase order's delivery counts once in the supplier's stats however its shipments change: no shipment can be created for a PO already received, and deleting a delivered shipment does not let the receipt count the same delivery again.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { Supplier } from '../../../src/modules/suppliers/model.js';
import { setupPoForOrg } from '../helpers/poFixture.js';

/** @param {any} app @param {Record<string, string>} auth @param {string} poId */
async function receiveFully(app, auth, poId) {
  const po = await request(app).get(`/api/v1/procurement/purchase-orders/${poId}`).set(auth);
  return request(app)
    .post(`/api/v1/procurement/purchase-orders/${poId}/receive`)
    .set(auth)
    .send({
      version: po.body.data.version,
      items: po.body.data.items.map((/** @type {any} */ l) => ({
        productId: String(l.productId?._id ?? l.productId),
        quantityReceived: l.orderedQty,
      })),
    });
}

const deliveries = async (/** @type {string} */ supplierId) =>
  (await Supplier.findById(supplierId).lean())?.totalDeliveries;

describe('a delivery is counted once (F9)', () => {
  it('refuses a shipment for a PO that was already received', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const org = await setupPoForOrg(app, 'f9a@shp.test', 'F9 Org A');
    const auth = { Authorization: `Bearer ${org.token}` };
    expect((await receiveFully(app, auth, org.poId)).status).toBe(201);
    expect(await deliveries(org.supplierId)).toBe(1);

    const shp = await request(app)
      .post('/api/v1/shipments')
      .set(auth)
      .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' });
    expect(shp.status).toBe(409);
    expect(shp.body.error.code).toBe('INVALID_STATE');
    expect(await deliveries(org.supplierId)).toBe(1);
  });

  it('a delivered shipment that is deleted does not let the receipt count again', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const org = await setupPoForOrg(app, 'f9b@shp.test', 'F9 Org B');
    const auth = { Authorization: `Bearer ${org.token}` };
    const shp = await request(app)
      .post('/api/v1/shipments')
      .set(auth)
      .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' });
    await request(app)
      .post(`/api/v1/shipments/${shp.body.data._id}/track`)
      .set(auth)
      .send({ action: 'deliver' });
    expect(await deliveries(org.supplierId)).toBe(1);
    const del = await request(app).delete(`/api/v1/shipments/${shp.body.data._id}`).set(auth);
    expect(del.status).toBe(200);

    expect((await receiveFully(app, auth, org.poId)).status).toBe(201);
    expect(await deliveries(org.supplierId)).toBe(1);
  });
});

// Purpose: overnight-5 L4/K7. A supplier or warehouse with a shipment still on its way cannot be deleted, even when its order is no longer open (fully received while the shipment travels); the refusal says a shipment may be the reason (L6/R4).
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { PurchaseOrder } from '../../../src/modules/procurement/model.js';
import { setupPoForOrg } from '../helpers/poFixture.js';

describe('deletes with a shipment in transit (K7)', () => {
  it('refuses to delete the supplier or warehouse of a shipment on its way', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const org = await setupPoForOrg(app, `k7-${crypto.randomUUID()}@shp.test`, 'K7 Org');
    const auth = { Authorization: `Bearer ${org.token}` };
    const shp = await request(app)
      .post('/api/v1/shipments')
      .set(auth)
      .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' });
    expect(shp.status).toBe(201);
    // The goods were received while the shipment is still tracked: the order is not open.
    await PurchaseOrder.updateOne({ _id: org.poId }, { $set: { status: 'RECEIVED' } });

    const supplier = await request(app).delete(`/api/v1/suppliers/${org.supplierId}`).set(auth);
    expect(supplier.status).toBe(409);
    expect(supplier.body.error.code).toBe('IN_USE');
    // L6/R4: the message names the blocker a user can act on.
    expect(supplier.body.error.message).toMatch(/shipment on its way/);
    const warehouse = await request(app)
      .delete(`/api/v1/warehouses/${shp.body.data.warehouseId}`)
      .set(auth);
    expect(warehouse.status).toBe(409);
    expect(warehouse.body.error.code).toBe('IN_USE');
    expect(warehouse.body.error.message).toMatch(/shipment on its way/);
  });
});

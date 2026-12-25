// Purpose: J6 / audit-2 G1. Advancing a shipment from OUT_FOR_DELIVERY to DELIVERED is a delivery like the "deliver" action: it records deliveredAt and counts the delivery in the supplier's stats.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { Supplier } from '../../../src/modules/suppliers/model.js';
import { setupPoForOrg } from '../helpers/poFixture.js';

describe('advance to DELIVERED (G1)', () => {
  it('records the delivery date and the supplier delivery', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const org = await setupPoForOrg(app, 'g1@shp.test', 'G1 Org');
    const auth = { Authorization: `Bearer ${org.token}` };
    const shp = await request(app)
      .post('/api/v1/shipments')
      .set(auth)
      .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' });
    /** @type {any} */
    let last = null;
    for (let i = 0; i < 3; i += 1) {
      last = await request(app)
        .post(`/api/v1/shipments/${shp.body.data._id}/track`)
        .set(auth)
        .send({ action: 'advance' });
      expect(last.status).toBe(200);
    }
    expect(last.body.data.status).toBe('DELIVERED');
    expect(last.body.data.deliveredAt).toBeTruthy();
    const stats = await Supplier.findById(org.supplierId).lean();
    expect(stats).toMatchObject({ totalDeliveries: 1, onTimeDeliveries: 1 });
  });
});

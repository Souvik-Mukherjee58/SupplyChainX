// Purpose: J5 / audit-1 F22. A shipment that was delayed in transit but delivered by its expected date counts as on time in the supplier's stats: on time is decided by the delivery date against the expected date at delivery, not by a delay flag that never clears.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { Supplier } from '../../../src/modules/suppliers/model.js';
import { setupPoForOrg } from '../helpers/poFixture.js';

describe('delayed in transit, delivered on time (F22)', () => {
  it('counts as an on-time delivery', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const org = await setupPoForOrg(app, 'f22@shp.test', 'F22 Org');
    const auth = { Authorization: `Bearer ${org.token}` };
    const shp = await request(app)
      .post('/api/v1/shipments')
      .set(auth)
      .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' });
    const delayed = await request(app)
      .post(`/api/v1/shipments/${shp.body.data._id}/track`)
      .set(auth)
      .send({ action: 'delay', delayHours: 240 });
    expect(delayed.body.data.delayed).toBe(true);
    const delivered = await request(app)
      .post(`/api/v1/shipments/${shp.body.data._id}/track`)
      .set(auth)
      .send({ action: 'deliver' });
    expect(delivered.status).toBe(200);
    expect(new Date(delivered.body.data.deliveredAt).getTime()).toBeLessThan(
      new Date(delivered.body.data.expectedDeliveryDate).getTime()
    );

    const stats = await Supplier.findById(org.supplierId).lean();
    expect(stats).toMatchObject({ totalDeliveries: 1, onTimeDeliveries: 1 });
  });

  it('a delivery after the expected date (moved earlier by a PATCH) still counts late', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const org = await setupPoForOrg(app, 'f22late@shp.test', 'F22 Late Org');
    const auth = { Authorization: `Bearer ${org.token}` };
    const shp = await request(app)
      .post('/api/v1/shipments')
      .set(auth)
      .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' });
    const patched = await request(app)
      .patch(`/api/v1/shipments/${shp.body.data._id}`)
      .set(auth)
      .send({ expectedDeliveryDate: new Date(Date.now() - 86400000).toISOString(), version: 1 });
    expect(patched.status).toBe(200);
    await request(app)
      .post(`/api/v1/shipments/${shp.body.data._id}/track`)
      .set(auth)
      .send({ action: 'deliver' });
    const stats = await Supplier.findById(org.supplierId).lean();
    expect(stats).toMatchObject({ totalDeliveries: 1, onTimeDeliveries: 0 });
  });
});

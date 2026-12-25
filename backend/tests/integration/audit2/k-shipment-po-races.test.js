// Purpose: J6 / audit-4 K1, K2, K4. A shipment and its purchase order cannot drift apart under concurrency: creating a shipment writes the order (conditionally on it still taking shipments), so it conflicts with a cancel or a full receipt running at the same time instead of slipping past it (K1, K2); and an order cannot be closed while a shipment is on its way (K4).
import crypto from 'node:crypto';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { PurchaseOrder } from '../../../src/modules/procurement/model.js';
import { procurementRepository } from '../../../src/modules/procurement/repository.js';
import { setupPoForOrg } from '../helpers/poFixture.js';

afterEach(() => vi.restoreAllMocks());

describe('shipments and purchase orders under concurrency (K1, K2, K4)', () => {
  it.each(['CANCELLED', 'RECEIVED'])(
    'a shipment that read the order before it became %s is refused',
    async (status) => {
      const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
      const org = await setupPoForOrg(app, `k1-${crypto.randomUUID()}@shp.test`, 'K1 Org');
      const auth = { Authorization: `Bearer ${org.token}` };
      const stale = await PurchaseOrder.findById(org.poId).lean();
      // The other transaction commits first: the order is now cancelled (or fully received)...
      await PurchaseOrder.updateOne({ _id: org.poId }, { $set: { status } });
      // ...while the shipment transaction still read it as OPEN.
      vi.spyOn(procurementRepository, 'findPurchaseOrderByIdAndOrg').mockResolvedValue(
        /** @type {any} */ (stale)
      );
      const shp = await request(app)
        .post('/api/v1/shipments')
        .set(auth)
        .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' });
      expect(shp.status).toBe(409);
      expect(shp.body.error.code).toBe('INVALID_STATE');
    }
  );

  it('an order with a shipment on its way cannot be closed', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const org = await setupPoForOrg(app, `k4-${crypto.randomUUID()}@shp.test`, 'K4 Org');
    const auth = { Authorization: `Bearer ${org.token}` };
    await request(app)
      .post('/api/v1/shipments')
      .set(auth)
      .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' });
    await PurchaseOrder.updateOne({ _id: org.poId }, { $set: { status: 'PARTIALLY_RECEIVED' } });
    const po = await PurchaseOrder.findById(org.poId).lean();
    const closed = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${org.poId}/close`)
      .set(auth)
      .send({ version: po?.version });
    expect(closed.status).toBe(409);
    expect(closed.body.error.code).toBe('IN_USE');
  });
});

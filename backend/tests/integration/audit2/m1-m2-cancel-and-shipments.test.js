// Purpose: J6 / audit-3 M1 and M2. A cancelled purchase order and its shipments stay consistent: no shipment can be created for a CANCELLED order (M1), and an order cannot be cancelled while it has a shipment that is not DELIVERED or CANCELLED (M2).
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { PurchaseOrder } from '../../../src/modules/procurement/model.js';
import { setupPoForOrg } from '../helpers/poFixture.js';

/** @param {any} app @param {Record<string, string>} auth @param {string} poId */
async function cancelPo(app, auth, poId) {
  const po = await PurchaseOrder.findById(poId).lean();
  return request(app)
    .post(`/api/v1/procurement/purchase-orders/${poId}/cancel`)
    .set(auth)
    .send({ version: po?.version });
}

describe('cancelled orders and shipments (M1, M2)', () => {
  it('no shipment for a CANCELLED purchase order', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const org = await setupPoForOrg(app, `m1-${crypto.randomUUID()}@shp.test`, 'M1 Org');
    const auth = { Authorization: `Bearer ${org.token}` };
    expect((await cancelPo(app, auth, org.poId)).status).toBe(200);
    const shp = await request(app)
      .post('/api/v1/shipments')
      .set(auth)
      .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' });
    expect(shp.status).toBe(409);
    expect(shp.body.error.code).toBe('INVALID_STATE');
  });

  it('no cancel while a shipment is on its way', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const org = await setupPoForOrg(app, `m2-${crypto.randomUUID()}@shp.test`, 'M2 Org');
    const auth = { Authorization: `Bearer ${org.token}` };
    await request(app)
      .post('/api/v1/shipments')
      .set(auth)
      .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' });
    const res = await cancelPo(app, auth, org.poId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('IN_USE');
    expect((await PurchaseOrder.findById(org.poId).lean())?.status).toBe('OPEN');
  });
});

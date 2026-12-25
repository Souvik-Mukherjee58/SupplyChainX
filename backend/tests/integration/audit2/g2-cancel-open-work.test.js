// Purpose: J6 / audit-2 G2. Work that will never complete can be cancelled: an OPEN purchase order with no receipts, and a DRAFT or APPROVED requisition, move to CANCELLED. A cancelled order no longer counts as stock on order, so auto-reorder resumes, and it no longer blocks deleting what it references.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { onOrderRepository } from '../../../src/modules/procurement/onOrder.repository.js';
import { PurchaseOrder } from '../../../src/modules/procurement/model.js';
import { setupPoForOrg } from '../helpers/poFixture.js';

const PASSWORD = 'StrongPassword123!';

describe('cancelling procurement work (G2)', () => {
  it('cancels an OPEN purchase order, which then no longer counts as on order', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const org = await setupPoForOrg(app, `g2-${crypto.randomUUID()}@shp.test`, 'G2 Org');
    const auth = { Authorization: `Bearer ${org.token}` };
    const po = await PurchaseOrder.findById(org.poId).lean();
    const keys = {
      orgId: org.orgId,
      warehouseId: po?.warehouseId,
      productId: po?.items[0]?.productId,
    };
    expect(await onOrderRepository.sumQuantityOnOrder(/** @type {any} */ (keys))).toBe(20);

    const cancelled = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${org.poId}/cancel`)
      .set(auth)
      .send({ version: po?.version });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('CANCELLED');
    expect(await onOrderRepository.sumQuantityOnOrder(/** @type {any} */ (keys))).toBe(0);

    const stale = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${org.poId}/cancel`)
      .set(auth)
      .send({ version: (po?.version ?? 1) + 5 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('CONFLICT');

    const again = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${org.poId}/cancel`)
      .set(auth)
      .send({ version: cancelled.body.data.version });
    expect(again.status).toBe(409);
  });

  it('cancels a DRAFT and an APPROVED requisition', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'G2 Reqs',
        name: 'Owner',
        email: `g2r-${crypto.randomUUID()}@test.dev`,
        password: PASSWORD,
      });
    const owner = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const invite = await request(app)
      .post('/api/v1/rbac/invites')
      .set(owner)
      .send({ email: `pm-${crypto.randomUUID()}@test.dev`, role: 'procurement_manager' });
    const accepted = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: invite.body.data.inviteToken, name: 'PM', password: PASSWORD });
    const pm = { Authorization: `Bearer ${accepted.body.data.accessToken}` };
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(owner)
      .send({ code: 'WH-G2', name: 'Hub', location: { city: 'Pune' }, capacityUnits: 10 });
    const prod = await request(app)
      .post('/api/v1/products')
      .set(owner)
      .send({ sku: 'SKU-G2', name: 'Part', category: 'parts', unitCostPaise: 100 });
    const draft = (/** @type {boolean} */ submit) =>
      request(app)
        .post('/api/v1/procurement/requisitions')
        .set(owner)
        .send({
          warehouseId: wh.body.data._id,
          items: [{ productId: prod.body.data._id, quantity: 2 }],
          submit,
        });
    const cancel = (/** @type {any} */ body) =>
      request(app)
        .post(`/api/v1/procurement/requisitions/${body._id}/cancel`)
        .set(pm)
        .send({ version: body.version });

    const d = (await draft(false)).body.data;
    const cancelledDraft = await cancel(d);
    expect(cancelledDraft.status).toBe(200);
    expect(cancelledDraft.body.data.status).toBe('CANCELLED');

    const s = (await draft(true)).body.data;
    const approved = await request(app)
      .post(`/api/v1/procurement/requisitions/${s._id}/approve`)
      .set(pm)
      .send({ version: s.version });
    expect(approved.status).toBe(200);
    const cancelledApproved = await cancel(approved.body.data);
    expect(cancelledApproved.status).toBe(200);
    expect(cancelledApproved.body.data.status).toBe('CANCELLED');
    expect((await cancel(cancelledApproved.body.data)).status).toBe(409);
  });
});

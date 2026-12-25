// Purpose: overnight-5 L2 (K3, with P2, K5, K6). A shipment can be cancelled while it has not reached its last leg (LABEL_CREATED, IN_TRANSIT, DELAYED). A cancelled shipment never counts as a delivery, frees its order (another shipment, a cancel or a close), is audited and announced; cancel and deliver racing each other have exactly one winner; and only roles that update shipments may cancel.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { AuditLog } from '../../../src/modules/audit/model.js';
import { Notification } from '../../../src/modules/notifications/model.js';
import { PurchaseOrder } from '../../../src/modules/procurement/model.js';
import { Supplier } from '../../../src/modules/suppliers/model.js';
import { setupPoForOrg } from '../helpers/poFixture.js';

const PASSWORD = 'StrongPassword123!';

async function setup() {
  const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
  const org = await setupPoForOrg(app, `l2-${crypto.randomUUID()}@shp.test`, 'L2 Org');
  const auth = { Authorization: `Bearer ${org.token}` };
  /** @param {string} role */
  const member = async (role) => {
    const invite = await request(app)
      .post('/api/v1/rbac/invites')
      .set(auth)
      .send({ email: `${role}-${crypto.randomUUID()}@test.dev`, role });
    const accepted = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: invite.body.data.inviteToken, name: role, password: PASSWORD });
    return { Authorization: `Bearer ${accepted.body.data.accessToken}` };
  };
  const ship = async () =>
    (
      await request(app)
        .post('/api/v1/shipments')
        .set(auth)
        .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' })
    ).body.data;
  /** @param {any} shp @param {string} action */
  const track = async (shp, action) =>
    (await request(app).post(`/api/v1/shipments/${shp._id}/track`).set(auth).send({ action })).body
      .data;
  /** @param {any} shp @param {Record<string, string>} [who] */
  const cancel = (shp, who = auth) =>
    request(app)
      .post(`/api/v1/shipments/${shp._id}/cancel`)
      .set(who)
      .send({ version: shp.version, reason: 'Supplier withdrew the load' });
  const stats = async () => Supplier.findById(org.supplierId).lean();
  const receiveAll = async () => {
    const po = await request(app).get(`/api/v1/procurement/purchase-orders/${org.poId}`).set(auth);
    return request(app)
      .post(`/api/v1/procurement/purchase-orders/${org.poId}/receive`)
      .set(auth)
      .send({
        version: po.body.data.version,
        items: po.body.data.items.map((/** @type {any} */ l) => ({
          productId: String(l.productId?._id ?? l.productId),
          quantityReceived: l.orderedQty,
        })),
      });
  };
  return { app, org, auth, member, ship, track, cancel, stats, receiveAll };
}

describe('shipment cancellation (L2)', () => {
  it('cancels a new shipment: audited, announced, not a delivery, and the order is free again', async () => {
    const { app, org, auth, ship, cancel, stats } = await setup();
    const shp = await ship();
    const res = await cancel(shp);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'Supplier withdrew the load',
    });
    expect(res.body.data.statusHistory.at(-1)).toMatchObject({ status: 'CANCELLED' });
    expect(await stats()).toMatchObject({ totalDeliveries: 0, onTimeDeliveries: 0 });
    expect(await AuditLog.countDocuments({ orgId: org.orgId, action: 'shipment.cancel' })).toBe(1);
    expect(
      await Notification.countDocuments({ orgId: org.orgId, type: 'shipment_cancelled' })
    ).toBe(1);

    // The order is unchanged and takes another shipment; with none on its way it can be cancelled.
    expect((await PurchaseOrder.findById(org.poId).lean())?.status).toBe('OPEN');
    const second = await ship();
    expect(second.status).toBe('LABEL_CREATED');
    expect((await cancel(second)).status).toBe(200);
    const po = await PurchaseOrder.findById(org.poId).lean();
    const cancelPo = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${org.poId}/cancel`)
      .set(auth)
      .send({ version: po?.version });
    expect(cancelPo.status).toBe(200);
  });

  it.each([
    ['IN_TRANSIT', ['advance']],
    ['DELAYED', ['delay']],
  ])('cancels a %s shipment', async (_status, actions) => {
    const { ship, track, cancel } = await setup();
    let shp = await ship();
    for (const action of actions) shp = await track(shp, action);
    expect((await cancel(shp)).status).toBe(200);
  });

  it.each([
    ['OUT_FOR_DELIVERY', ['advance', 'advance']],
    ['DELIVERED', ['deliver']],
  ])('refuses to cancel a %s shipment', async (_status, actions) => {
    const { ship, track, cancel } = await setup();
    let shp = await ship();
    for (const action of actions) shp = await track(shp, action);
    const res = await cancel(shp);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_TRANSITION');
  });

  it('refuses a second cancel and a stale version', async () => {
    const { ship, cancel } = await setup();
    const shp = await ship();
    const first = await cancel(shp);
    const again = await cancel(first.body.data);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_TRANSITION');
    const other = await ship();
    const stale = await cancel({ ...other, version: other.version + 3 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('CONFLICT');
  });

  it('cancel and deliver racing each other: exactly one wins, and stats match the winner', async () => {
    const { app, auth, ship, cancel, stats } = await setup();
    const shp = await ship();
    const [cancelled, delivered] = await Promise.all([
      cancel(shp),
      request(app).post(`/api/v1/shipments/${shp._id}/track`).set(auth).send({ action: 'deliver' }),
    ]);
    expect([cancelled.status, delivered.status].sort()).toEqual([200, 409]);
    const final = await stats();
    expect(final?.totalDeliveries).toBe(delivered.status === 200 ? 1 : 0);
  });

  it('only roles that update shipments may cancel one', async () => {
    const { member, ship, cancel } = await setup();
    const shp = await ship();
    expect((await cancel(shp, await member('analyst'))).status).toBe(403);
    expect((await cancel(shp, await member('supply_chain_manager'))).status).toBe(200);
  });

  it('K6: a delivery received with only cancelled shipments counts once on receipt', async () => {
    const { ship, cancel, stats, receiveAll } = await setup();
    expect((await cancel(await ship())).status).toBe(200);
    const received = await receiveAll();
    expect(received.status).toBe(201);
    expect((await stats())?.totalDeliveries).toBe(1);
  });

  it('P2, K5: an order is not cancelled with a shipment on its way or delivered but not received', async () => {
    const { app, org, auth, ship, track } = await setup();
    const cancelPo = async () => {
      const po = await PurchaseOrder.findById(org.poId).lean();
      return request(app)
        .post(`/api/v1/procurement/purchase-orders/${org.poId}/cancel`)
        .set(auth)
        .send({ version: po?.version });
    };
    const shp = await ship();
    const onTheWay = await cancelPo();
    expect(onTheWay.status).toBe(409);
    expect(onTheWay.body.error.message).toMatch(/cancel the shipment/i);
    await track(shp, 'deliver');
    const delivered = await cancelPo();
    expect(delivered.status).toBe(409);
    expect(delivered.body.error.message).toMatch(/receive/i);
  });
  it('R1: a shipment whose order was fully received is not cancelled; its delivery still counts once', async () => {
    const { ship, track, cancel, stats, receiveAll } = await setup();
    const shp = await ship();
    expect((await receiveAll()).status).toBe(201);
    // The receipt leaves the delivery to the shipment (A5), so the shipment must stay deliverable.
    expect((await stats())?.totalDeliveries).toBe(0);
    const refused = await cancel(shp);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('INVALID_STATE');
    expect(refused.body.error.message).toMatch(/mark the shipment delivered/i);
    expect((await track(shp, 'deliver')).status).toBe('DELIVERED');
    expect((await stats())?.totalDeliveries).toBe(1);
  });

  it('R1: cancel and full receipt racing each other never lose the delivery', async () => {
    const { ship, track, cancel, stats, receiveAll } = await setup();
    const shp = await ship();
    const [cancelled, received] = await Promise.all([cancel(shp), receiveAll()]);
    expect(received.status).toBe(201);
    if (cancelled.status === 200) {
      expect((await stats())?.totalDeliveries).toBe(1);
    } else {
      expect(cancelled.status).toBe(409);
      expect((await track(shp, 'deliver')).status).toBe('DELIVERED');
      expect((await stats())?.totalDeliveries).toBe(1);
    }
  });
  it.each(['CLOSED', 'CANCELLED'])(
    'F2: a shipment left on its way by a %s order (data from before K4/G2) can still be cancelled',
    async (status) => {
      const { org, ship, cancel, stats } = await setup();
      const shp = await ship();
      await PurchaseOrder.updateOne({ _id: org.poId }, { $set: { status } });
      const res = await cancel(shp);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('CANCELLED');
      // The finished order gains no delivery (K4's intent).
      expect((await stats())?.totalDeliveries).toBe(0);
    }
  );
});

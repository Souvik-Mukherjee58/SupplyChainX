import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { Supplier } from '../../src/modules/suppliers/model.js';
import { Notification } from '../../src/modules/notifications/model.js';
import { PurchaseOrder } from '../../src/modules/procurement/model.js';

async function setupPoForOrg(app, email, orgName) {
  const reg = await request(app).post('/api/v1/auth/register').send({
    orgName,
    name: 'Ops Owner',
    email,
    password: 'Password123!',
  });
  const token = reg.body.data.accessToken;
  const orgId = reg.body.data.user.orgId;

  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set('Authorization', `Bearer ${token}`)
    .send({
      code: 'WH-SHP',
      name: 'Port Hub',
      location: { city: 'Mumbai', country: 'IN' },
      capacityUnits: 1000,
    });

  const sup = await request(app)
    .post('/api/v1/suppliers')
    .set('Authorization', `Bearer ${token}`)
    .send({
      code: 'SUP-SHP',
      name: 'Apex Carrier Ltd',
      category: 'logistics',
      contact: { name: 'Ana', email: 'ana@apex.test' },
      leadTimeDays: 5,
    });

  const prod = await request(app)
    .post('/api/v1/products')
    .set('Authorization', `Bearer ${token}`)
    .send({
      sku: 'SKU-SHP-1',
      name: 'Valve Assembly',
      category: 'parts',
      unitCostPaise: 3000,
      reorderPoint: 10,
      safetyStock: 5,
    });

  // Invite a procurement manager so approver != requester
  const invite = await request(app)
    .post('/api/v1/rbac/invites')
    .set('Authorization', `Bearer ${token}`)
    .send({ email: `proc+${email}`, role: 'procurement_manager' });

  const regApprover = await request(app).post('/api/v1/auth/accept-invite').send({
    token: invite.body.data.inviteToken,
    name: 'Approver User',
    password: 'Password123!',
  });
  const approverToken = regApprover.body.data.accessToken;

  const reqCreated = await request(app)
    .post('/api/v1/procurement/requisitions')
    .set('Authorization', `Bearer ${token}`)
    .send({
      warehouseId: wh.body.data._id,
      supplierId: sup.body.data._id,
      items: [{ productId: prod.body.data._id, quantity: 20 }],
      submit: true,
    });

  const approved = await request(app)
    .post(`/api/v1/procurement/requisitions/${reqCreated.body.data._id}/approve`)
    .set('Authorization', `Bearer ${approverToken}`)
    .send({ version: reqCreated.body.data.version });

  const poCreated = await request(app)
    .post(`/api/v1/procurement/requisitions/${approved.body.data._id}/convert-to-po`)
    .set('Authorization', `Bearer ${approverToken}`)
    .send({
      version: approved.body.data.version,
      supplierId: sup.body.data._id,
      expectedDeliveryDate: new Date(Date.now() + 5 * 86400 * 1000).toISOString(),
    });
  expect(poCreated.status).toBe(201);

  return {
    token,
    orgId,
    poId: poCreated.body.data._id,
    supplierId: sup.body.data._id,
  };
}

describe('Shipments & Simulated Carrier Adapter (2.4)', () => {
  it('creates shipment, tracks simulated carrier progression, flags delay + emits notification, and updates supplier metrics on delivery', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config });

    const orgA = await setupPoForOrg(app, 'shpA@test.dev', 'Ship Org A');
    const orgB = await setupPoForOrg(app, 'shpB@test.dev', 'Ship Org B');

    const created = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        purchaseOrderId: orgA.poId,
        carrierCode: 'SIM-EXPRESS',
        origin: 'Pune Factory',
        distanceKm: 220,
      });

    expect(created.status).toBe(201);
    const shp = created.body.data;
    expect(shp.status).toBe('LABEL_CREATED');
    expect(shp.delayed).toBe(false);
    expect(shp.statusHistory).toHaveLength(1);
    expect(shp.trackingNumber).toMatch(/^SIM-EXPRESS-/);

    // Cross-org access returns 404
    const crossGet = await request(app)
      .get(`/api/v1/shipments/${shp._id}`)
      .set('Authorization', `Bearer ${orgB.token}`);
    expect(crossGet.status).toBe(404);

    // Advance once -> IN_TRANSIT
    const advanceRes = await request(app)
      .post(`/api/v1/shipments/${shp._id}/track`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ action: 'advance' });
    expect(advanceRes.status).toBe(200);
    expect(advanceRes.body.data.status).toBe('IN_TRANSIT');
    expect(advanceRes.body.data.statusHistory).toHaveLength(2);

    // Flag delay -> delayed = true, ETA shifted, persisted Notification created
    const delayRes = await request(app)
      .post(`/api/v1/shipments/${shp._id}/track`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        action: 'delay',
        delayHours: 72,
        location: 'Nhava Sheva Customs',
        message: 'Port inspection delay',
      });
    expect(delayRes.status).toBe(200);
    expect(delayRes.body.data.status).toBe('DELAYED');
    expect(delayRes.body.data.delayed).toBe(true);
    expect(new Date(delayRes.body.data.eta).getTime()).toBeGreaterThan(
      new Date(delayRes.body.data.expectedDeliveryDate).getTime()
    );
    expect(await Notification.countDocuments({ orgId: orgA.orgId, type: 'shipment_delayed' })).toBe(
      1
    );

    // Deliver delayed shipment -> marks DELIVERED and records totalDeliveries=1, onTimeDeliveries=0
    const deliverRes = await request(app)
      .post(`/api/v1/shipments/${shp._id}/track`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ action: 'deliver' });
    expect(deliverRes.status).toBe(200);
    expect(deliverRes.body.data.status).toBe('DELIVERED');

    const supplierAfter = await Supplier.findById(orgA.supplierId).lean();
    expect(supplierAfter.totalDeliveries).toBe(1);
    expect(supplierAfter.onTimeDeliveries).toBe(0);

    // Create another shipment without delay and deliver immediately -> onTimeDeliveries increments
    const onTimeCreate = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ purchaseOrderId: orgA.poId, carrierCode: 'SIM-COASTAL' });
    expect(onTimeCreate.status).toBe(201);

    const onTimeDeliver = await request(app)
      .post(`/api/v1/shipments/${onTimeCreate.body.data._id}/track`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ action: 'deliver' });
    expect(onTimeDeliver.status).toBe(200);

    const supplierFinal = await Supplier.findById(orgA.supplierId).lean();
    expect(supplierFinal.totalDeliveries).toBe(2);
    expect(supplierFinal.onTimeDeliveries).toBe(1);
  });
});

describe('shipment creation guards', () => {
  it('refuses a purchase order that does not exist (404) or is closed (409)', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const org = await setupPoForOrg(app, 'guards@shp.test', 'Shipment Guards Org');
    const auth = { Authorization: `Bearer ${org.token}` };

    const missing = await request(app)
      .post('/api/v1/shipments')
      .set(auth)
      .send({ purchaseOrderId: '64b0000000000000000000ff', carrierCode: 'SIM-EXPRESS' });
    expect(missing.status).toBe(404);
    expect(missing.body.error.message).toBe('Purchase order not found');

    // Closing needs a full receipt first; the guard only reads the status, so set it directly.
    await PurchaseOrder.updateOne({ _id: org.poId }, { $set: { status: 'CLOSED' } });
    const closed = await request(app)
      .post('/api/v1/shipments')
      .set(auth)
      .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' });
    expect(closed.status).toBe(409);
    expect(closed.body.error.code).toBe('INVALID_STATE');
    expect((await request(app).get('/api/v1/shipments').set(auth)).body.meta.total).toBe(0);
  });
});

describe('one delivery is counted once in supplier stats (audit A5)', () => {
  it('a PO whose shipment was delivered does not count again when received', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const org = await setupPoForOrg(app, 'a5@shp.test', 'A5 Org');
    const auth = { Authorization: `Bearer ${org.token}` };
    const shp = await request(app)
      .post('/api/v1/shipments')
      .set(auth)
      .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' });
    await request(app)
      .post(`/api/v1/shipments/${shp.body.data._id}/track`)
      .set(auth)
      .send({ action: 'deliver' });
    expect((await Supplier.findById(org.supplierId).lean())?.totalDeliveries).toBe(1);

    const po = await request(app).get(`/api/v1/procurement/purchase-orders/${org.poId}`).set(auth);
    const received = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${org.poId}/receive`)
      .set(auth)
      .send({
        version: po.body.data.version,
        items: po.body.data.items.map((/** @type {any} */ l) => ({
          productId: String(l.productId?._id ?? l.productId),
          quantityReceived: l.orderedQty,
        })),
      });
    expect(received.status).toBe(201);
    expect((await Supplier.findById(org.supplierId).lean())?.totalDeliveries).toBe(1);
  });
});

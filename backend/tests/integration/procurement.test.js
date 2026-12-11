import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { AuditLog } from '../../src/modules/audit/model.js';
import { InventoryBalance } from '../../src/modules/inventory/model.js';

async function setupProcurementEnv(app) {
  const reg = await request(app).post('/api/v1/auth/register').send({
    orgName: 'Proc Org',
    name: 'Requester Owner',
    email: 'owner@proc.test',
    password: 'StrongPassword123!',
  });
  const ownerToken = reg.body.data.accessToken;
  const orgId = reg.body.data.user.orgId;

  const inv = await request(app)
    .post('/api/v1/rbac/invites')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ email: 'pm@proc.test', role: 'procurement_manager' });

  const accept = await request(app).post('/api/v1/auth/accept-invite').send({
    token: inv.body.data.inviteToken,
    name: 'Procurement Manager',
    password: 'StrongPassword123!',
  });
  const pmToken = accept.body.data.accessToken;

  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({
      code: 'WH-PROC',
      name: 'Main Depot',
      location: { city: 'Delhi', country: 'IN' },
      capacityUnits: 5000,
    });

  const sup = await request(app)
    .post('/api/v1/suppliers')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({
      code: 'SUP-PROC',
      name: 'Reliable Parts Ltd',
      category: 'hardware',
      contact: { name: 'Meera', email: 'meera@reliable.test' },
      leadTimeDays: 5,
    });

  const prod = await request(app)
    .post('/api/v1/products')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({
      sku: 'SKU-PROC-1',
      name: 'Industrial Bearing',
      category: 'hardware',
      unit: 'unit',
      unitCostPaise: 2501,
      reorderPoint: 10,
      safetyStock: 4,
      preferredSupplierId: sup.body.data._id,
    });

  return {
    orgId,
    ownerToken,
    pmToken,
    warehouseId: wh.body.data._id,
    supplierId: sup.body.data._id,
    productId: prod.body.data._id,
  };
}

describe('Procurement State Machine, Concurrency & Receipts (1.7)', () => {
  let app;
  let env;

  beforeEach(async () => {
    app = createApp({ config: loadConfig(process.env) });
    env = await setupProcurementEnv(app);
  });

  async function createDraftRequisition(quantity = 10, unitCostPaise = 2501) {
    const res = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({
        warehouseId: env.warehouseId,
        supplierId: env.supplierId,
        items: [{ productId: env.productId, quantity, unitCostPaise }],
      });
    return res.body.data;
  }

  async function createOpenPo(quantity = 10, unitCostPaise = 2501) {
    const reqDoc = await createDraftRequisition(quantity, unitCostPaise);
    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/submit`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 1 });
    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/approve`)
      .set('Authorization', `Bearer ${env.pmToken}`)
      .send({ version: 2 });
    const poRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/convert-to-po`)
      .set('Authorization', `Bearer ${env.pmToken}`)
      .send({
        version: 3,
        supplierId: env.supplierId,
        expectedDeliveryDate: new Date(Date.now() + 5 * 86400000).toISOString(),
      });
    return poRes.body.data;
  }

  it('creates a DRAFT requisition with audit entry', async () => {
    const reqDoc = await createDraftRequisition();
    expect(reqDoc.status).toBe('DRAFT');
    expect(reqDoc.version).toBe(1);
    const logs = await AuditLog.find({ orgId: env.orgId, action: 'requisition.create' });
    expect(logs).toHaveLength(1);
  });

  it('rejects self-approval and self-rejection by requester (403 SELF_APPROVAL_FORBIDDEN)', async () => {
    const reqDoc = await createDraftRequisition();
    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/submit`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 1 });

    const selfApprove = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/approve`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 2 });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.error.code).toBe('SELF_APPROVAL_FORBIDDEN');

    const selfReject = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/reject`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 2, reason: 'Self reject' });
    expect(selfReject.status).toBe(403);
    expect(selfReject.body.error.code).toBe('SELF_APPROVAL_FORBIDDEN');
  });

  it('forbids DRAFT -> approve, reject, and convert-to-po via API (409 INVALID_TRANSITION)', async () => {
    const reqDoc = await createDraftRequisition();

    for (const [action, body] of [
      ['approve', { version: 1 }],
      ['reject', { version: 1, reason: 'x' }],
      [
        'convert-to-po',
        { version: 1, supplierId: env.supplierId, expectedDeliveryDate: new Date().toISOString() },
      ],
    ]) {
      const res = await request(app)
        .post(`/api/v1/procurement/requisitions/${reqDoc._id}/${action}`)
        .set('Authorization', `Bearer ${env.pmToken}`)
        .send(body);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INVALID_TRANSITION');
    }
  });

  it('allows SUBMITTED -> REJECTED and forbids all transitions out of REJECTED', async () => {
    const reqDoc = await createDraftRequisition();
    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/submit`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 1 });

    const rej = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/reject`)
      .set('Authorization', `Bearer ${env.pmToken}`)
      .send({ version: 2, reason: 'Out of budget' });
    expect(rej.status).toBe(200);
    expect(rej.body.data.status).toBe('REJECTED');

    const afterRej = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/approve`)
      .set('Authorization', `Bearer ${env.pmToken}`)
      .send({ version: 3 });
    expect(afterRej.status).toBe(409);
    expect(afterRej.body.error.code).toBe('INVALID_TRANSITION');
  });

  it('forbids SUBMITTED -> submit/convert-to-po and APPROVED -> submit/approve/reject', async () => {
    const reqDoc = await createDraftRequisition();
    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/submit`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 1 });

    const subAgain = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/submit`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 2 });
    expect(subAgain.status).toBe(409);

    const convSub = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/convert-to-po`)
      .set('Authorization', `Bearer ${env.pmToken}`)
      .send({
        version: 2,
        supplierId: env.supplierId,
        expectedDeliveryDate: new Date().toISOString(),
      });
    expect(convSub.status).toBe(409);

    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/approve`)
      .set('Authorization', `Bearer ${env.pmToken}`)
      .send({ version: 2 });

    const appAgain = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/approve`)
      .set('Authorization', `Bearer ${env.pmToken}`)
      .send({ version: 3 });
    expect(appAgain.status).toBe(409);
  });

  it('returns 409 CONFLICT on stale version across requisition and PO mutations', async () => {
    const reqDoc = await createDraftRequisition();
    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/submit`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 1 });

    const staleSubmit = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/submit`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 1 });
    expect(staleSubmit.status).toBe(409);
    expect(staleSubmit.body.error.code).toBe('CONFLICT');

    const staleApprove = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqDoc._id}/approve`)
      .set('Authorization', `Bearer ${env.pmToken}`)
      .send({ version: 1 });
    expect(staleApprove.status).toBe(409);
    expect(staleApprove.body.error.code).toBe('CONFLICT');

    const po = await createOpenPo(10, 2500);
    const staleReceive = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 99, items: [{ productId: env.productId, quantityReceived: 5 }] });
    expect(staleReceive.status).toBe(409);
    expect(staleReceive.body.error.code).toBe('CONFLICT');
  });

  it('forbids closing an OPEN PO with zero receipts and forbids receiving/closing a CLOSED PO', async () => {
    const po = await createOpenPo(10, 2500);

    const closeOpen = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/close`)
      .set('Authorization', `Bearer ${env.pmToken}`)
      .send({ version: 1 });
    expect(closeOpen.status).toBe(409);
    expect(closeOpen.body.error.code).toBe('INVALID_TRANSITION');

    await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 1, items: [{ productId: env.productId, quantityReceived: 4 }] });

    const closePartial = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/close`)
      .set('Authorization', `Bearer ${env.pmToken}`)
      .send({ version: 2 });
    expect(closePartial.status).toBe(200);
    expect(closePartial.body.data.status).toBe('CLOSED');

    const receiveClosed = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 3, items: [{ productId: env.productId, quantityReceived: 1 }] });
    expect(receiveClosed.status).toBe(409);
  });

  it('handles partial receipts atomically with integer-paise valuation and updates supplier stats on full receipt', async () => {
    const po = await createOpenPo(7, 333); // 7 * 333 = 2331 paise

    const rec1 = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 1, items: [{ productId: env.productId, quantityReceived: 3 }] });
    expect(rec1.status).toBe(201);
    expect(rec1.body.data.purchaseOrder.status).toBe('PARTIALLY_RECEIVED');
    expect(rec1.body.data.receipt.totalCostPaise).toBe(999);

    const rec2 = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 2, items: [{ productId: env.productId, quantityReceived: 4 }] });
    expect(rec2.status).toBe(201);
    expect(rec2.body.data.purchaseOrder.status).toBe('RECEIVED');
    expect(rec2.body.data.receipt.totalCostPaise).toBe(1332);

    const bal = await InventoryBalance.findOne({ orgId: env.orgId, productId: env.productId });
    expect(bal.quantity).toBe(7);
    expect(bal.totalValuePaise).toBe(2331);
    expect(bal.avgCostPaise).toBe(333);

    const supCheck = await request(app)
      .get(`/api/v1/suppliers/${env.supplierId}`)
      .set('Authorization', `Bearer ${env.ownerToken}`);
    expect(supCheck.body.data.totalDeliveries).toBe(1);
    expect(supCheck.body.data.onTimeDeliveries).toBe(1);
  });

  it('rejects over-receipt and invalid product on goods receipt with 400', async () => {
    const po = await createOpenPo(5, 1000);

    const over = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({ version: 1, items: [{ productId: env.productId, quantityReceived: 6 }] });
    expect(over.status).toBe(400);
    expect(over.body.error.code).toBe('OVER_RECEIPT');

    const badProd = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
      .set('Authorization', `Bearer ${env.ownerToken}`)
      .send({
        version: 1,
        items: [{ productId: '507f1f77bcf86cd799439099', quantityReceived: 1 }],
      });
    expect(badProd.status).toBe(400);
    expect(badProd.body.error.code).toBe('INVALID_RECEIPT_ITEM');
  });

  it('handles concurrent receipts on one PO via Promise.all so stock updates exactly once', async () => {
    const po = await createOpenPo(10, 1500);

    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
        .set('Authorization', `Bearer ${env.ownerToken}`)
        .send({ version: 1, items: [{ productId: env.productId, quantityReceived: 5 }] }),
      request(app)
        .post(`/api/v1/procurement/purchase-orders/${po._id}/receive`)
        .set('Authorization', `Bearer ${env.ownerToken}`)
        .send({ version: 1, items: [{ productId: env.productId, quantityReceived: 5 }] }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const bal = await InventoryBalance.findOne({ orgId: env.orgId, productId: env.productId });
    expect(bal.quantity).toBe(5);
    expect(bal.totalValuePaise).toBe(7500);
  });

  it('lists and gets requisitions/POs and rejects bad IDs or unknown query params with 400', async () => {
    const po = await createOpenPo(4, 1000);

    const listReq = await request(app)
      .get('/api/v1/procurement/requisitions?status=CONVERTED_TO_PO')
      .set('Authorization', `Bearer ${env.ownerToken}`);
    expect(listReq.status).toBe(200);
    expect(listReq.body.data).toHaveLength(1);

    const getReq = await request(app)
      .get(`/api/v1/procurement/requisitions/${po.requisitionId}`)
      .set('Authorization', `Bearer ${env.ownerToken}`);
    expect(getReq.status).toBe(200);

    const listPo = await request(app)
      .get('/api/v1/procurement/purchase-orders?status=OPEN')
      .set('Authorization', `Bearer ${env.ownerToken}`);
    expect(listPo.status).toBe(200);
    expect(listPo.body.data).toHaveLength(1);

    const getPo = await request(app)
      .get(`/api/v1/procurement/purchase-orders/${po._id}`)
      .set('Authorization', `Bearer ${env.ownerToken}`);
    expect(getPo.status).toBe(200);

    const badId = await request(app)
      .get('/api/v1/procurement/purchase-orders/bad-id')
      .set('Authorization', `Bearer ${env.ownerToken}`);
    expect(badId.status).toBe(400);

    const badQuery = await request(app)
      .get('/api/v1/procurement/requisitions?unknown=1')
      .set('Authorization', `Bearer ${env.ownerToken}`);
    expect(badQuery.status).toBe(400);

    const badPoQuery = await request(app)
      .get('/api/v1/procurement/purchase-orders?unknown=1')
      .set('Authorization', `Bearer ${env.ownerToken}`);
    expect(badPoQuery.status).toBe(400);
  });
});

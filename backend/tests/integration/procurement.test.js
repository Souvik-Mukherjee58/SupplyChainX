import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';

async function setupProcurementEnv(app) {
  const reg = await request(app).post('/api/v1/auth/register').send({
    orgName: 'Proc Org',
    name: 'Requester Owner',
    email: 'owner@proc.test',
    password: 'StrongPassword123!',
  });
  const ownerToken = reg.body.data.accessToken;

  // Invite a procurement manager as second user (approver != requester)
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
      unitCostPaise: 2500,
      reorderPoint: 10,
      safetyStock: 4,
      preferredSupplierId: sup.body.data._id,
    });

  return {
    ownerToken,
    pmToken,
    warehouseId: wh.body.data._id,
    supplierId: sup.body.data._id,
    productId: prod.body.data._id,
  };
}

describe('Procurement Workflow, Segregation of Duties & Optimistic Concurrency (1.7)', () => {
  it('enforces requester != approver, partial receipts updating inventory atomically, close, and 409 version conflict', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const { ownerToken, pmToken, warehouseId, supplierId, productId } =
      await setupProcurementEnv(app);

    // 1. Create requisition as owner (DRAFT)
    const createReq = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        warehouseId,
        supplierId,
        notes: 'Restock bearings',
        items: [{ productId, quantity: 10, unitCostPaise: 2500 }],
      });
    expect(createReq.status).toBe(201);
    const reqId = createReq.body.data._id;
    expect(createReq.body.data.status).toBe('DRAFT');
    expect(createReq.body.data.version).toBe(1);

    // Cannot approve a DRAFT requisition directly (forbidden state transition)
    const approveDraft = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqId}/approve`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({ version: 1 });
    expect(approveDraft.status).toBe(409);
    expect(approveDraft.body.error.code).toBe('INVALID_TRANSITION');

    // 2. Submit requisition (version 1 -> 2)
    const submitRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqId}/submit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ version: 1 });
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.data.status).toBe('SUBMITTED');
    expect(submitRes.body.data.version).toBe(2);

    // Stale version -> 409 CONFLICT
    const staleSubmit = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqId}/submit`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ version: 1 });
    expect(staleSubmit.status).toBe(409);
    expect(staleSubmit.body.error.code).toBe('CONFLICT');

    // 3. Self-approval by requester (owner) MUST be rejected (403)
    const selfApprove = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqId}/approve`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ version: 2 });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.error.code).toBe('SELF_APPROVAL_FORBIDDEN');

    // 4. Procurement Manager approves (version 2 -> 3)
    const approveRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqId}/approve`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({ version: 2 });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe('APPROVED');
    expect(approveRes.body.data.version).toBe(3);

    // 5. Convert approved requisition to Purchase Order
    const expectedDate = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
    const poRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqId}/convert-to-po`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({ version: 3, supplierId, expectedDeliveryDate: expectedDate });
    expect(poRes.status).toBe(201);
    const poId = poRes.body.data._id;
    expect(poRes.body.data.status).toBe('OPEN');
    expect(poRes.body.data.totalAmountPaise).toBe(25000);
    expect(poRes.body.data.version).toBe(1);

    // Cannot close OPEN PO with zero receipts
    const closeOpen = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${poId}/close`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({ version: 1 });
    expect(closeOpen.status).toBe(409);

    // 6. Partial Goods Receipt (4 of 10 units)
    const rec1 = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${poId}/receive`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        version: 1,
        items: [{ productId, quantityReceived: 4 }],
        notes: 'Batch 1 arrived',
      });
    expect(rec1.status).toBe(201);
    expect(rec1.body.data.purchaseOrder.status).toBe('PARTIALLY_RECEIVED');
    expect(rec1.body.data.purchaseOrder.version).toBe(2);

    // Verify inventory updated atomically to 4 units @ 2500 paise
    const bal1 = await request(app)
      .get('/api/v1/inventory/balances')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(bal1.body.data[0].quantity).toBe(4);
    expect(bal1.body.data[0].totalValuePaise).toBe(10000);

    // 7. Final Goods Receipt (6 of 10 units) -> RECEIVED
    const rec2 = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${poId}/receive`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        version: 2,
        items: [{ productId, quantityReceived: 6 }],
        notes: 'Batch 2 arrived on time',
      });
    expect(rec2.status).toBe(201);
    expect(rec2.body.data.purchaseOrder.status).toBe('RECEIVED');
    expect(rec2.body.data.purchaseOrder.version).toBe(3);

    const bal2 = await request(app)
      .get('/api/v1/inventory/balances')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(bal2.body.data[0].quantity).toBe(10);
    expect(bal2.body.data[0].totalValuePaise).toBe(25000);

    // Supplier delivery stats updated (on-time)
    const supCheck = await request(app)
      .get(`/api/v1/suppliers/${supplierId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(supCheck.body.data.totalDeliveries).toBe(1);
    expect(supCheck.body.data.onTimeDeliveries).toBe(1);

    // 8. Close PO
    const closeRes = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${poId}/close`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({ version: 3 });
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.data.status).toBe('CLOSED');
    expect(closeRes.body.data.version).toBe(4);

    // 9. List & Get requisitions and POs + Reject flow
    const listReqs = await request(app)
      .get('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(listReqs.status).toBe(200);
    expect(listReqs.body.data).toHaveLength(1);

    const getReq = await request(app)
      .get(`/api/v1/procurement/requisitions/${reqId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(getReq.status).toBe(200);

    const listPos = await request(app)
      .get('/api/v1/procurement/purchase-orders')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(listPos.status).toBe(200);
    expect(listPos.body.data).toHaveLength(1);

    const getPo = await request(app)
      .get(`/api/v1/procurement/purchase-orders/${poId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(getPo.status).toBe(200);
    expect(getPo.body.data.receipts).toHaveLength(2);

    const rejReq = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        warehouseId,
        submit: true,
        items: [{ productId, quantity: 3 }],
      });
    const rejRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${rejReq.body.data._id}/reject`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({ version: 1, reason: 'Over budget' });
    expect(rejRes.status).toBe(200);
    expect(rejRes.body.data.status).toBe('REJECTED');
  });
});

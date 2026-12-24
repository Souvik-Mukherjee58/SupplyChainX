// Purpose: An org with a warehouse, supplier, product and an approved purchase order (20 units, due in 5 days), created through the API, for shipment and receipt tests.
import request from 'supertest';
import { expect } from 'vitest';

/**
 * @param {import('express').Express} app
 * @param {string} email
 * @param {string} orgName
 */
export async function setupPoForOrg(app, email, orgName) {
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

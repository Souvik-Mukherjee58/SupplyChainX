import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';

const ISOLATION_CASES = [
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/warehouses/:id',
    url: (ids) => `/api/v1/warehouses/${ids.whId}`,
  },
  {
    method: 'patch',
    methodUpper: 'PATCH',
    path: '/api/v1/warehouses/:id',
    url: (ids) => `/api/v1/warehouses/${ids.whId}`,
    body: () => ({ name: 'Hijack' }),
  },
  {
    method: 'delete',
    methodUpper: 'DELETE',
    path: '/api/v1/warehouses/:id',
    url: (ids) => `/api/v1/warehouses/${ids.whId}`,
  },
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/suppliers/:id',
    url: (ids) => `/api/v1/suppliers/${ids.supId}`,
  },
  {
    method: 'patch',
    methodUpper: 'PATCH',
    path: '/api/v1/suppliers/:id',
    url: (ids) => `/api/v1/suppliers/${ids.supId}`,
    body: () => ({ name: 'Hijack' }),
  },
  {
    method: 'delete',
    methodUpper: 'DELETE',
    path: '/api/v1/suppliers/:id',
    url: (ids) => `/api/v1/suppliers/${ids.supId}`,
  },
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/products/:id',
    url: (ids) => `/api/v1/products/${ids.prodId}`,
  },
  {
    method: 'patch',
    methodUpper: 'PATCH',
    path: '/api/v1/products/:id',
    url: (ids) => `/api/v1/products/${ids.prodId}`,
    body: () => ({ name: 'Hijack' }),
  },
  {
    method: 'delete',
    methodUpper: 'DELETE',
    path: '/api/v1/products/:id',
    url: (ids) => `/api/v1/products/${ids.prodId}`,
  },
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/procurement/requisitions/:id',
    url: (ids) => `/api/v1/procurement/requisitions/${ids.reqId}`,
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/requisitions/:id/submit',
    url: (ids) => `/api/v1/procurement/requisitions/${ids.reqId}/submit`,
    body: () => ({ version: 1 }),
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/requisitions/:id/approve',
    url: (ids) => `/api/v1/procurement/requisitions/${ids.reqId}/approve`,
    body: () => ({ version: 1 }),
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/requisitions/:id/reject',
    url: (ids) => `/api/v1/procurement/requisitions/${ids.reqId}/reject`,
    body: () => ({ version: 1 }),
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/requisitions/:id/convert-to-po',
    url: (ids) => `/api/v1/procurement/requisitions/${ids.reqId}/convert-to-po`,
    body: (ids) => ({
      version: 1,
      supplierId: ids.supId,
      expectedDeliveryDate: new Date().toISOString(),
    }),
  },
  {
    method: 'get',
    methodUpper: 'GET',
    path: '/api/v1/procurement/purchase-orders/:id',
    url: (ids) => `/api/v1/procurement/purchase-orders/${ids.poId}`,
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/purchase-orders/:id/receive',
    url: (ids) => `/api/v1/procurement/purchase-orders/${ids.poId}/receive`,
    body: (ids) => ({ version: 1, items: [{ productId: ids.prodId, quantityReceived: 1 }] }),
  },
  {
    method: 'post',
    methodUpper: 'POST',
    path: '/api/v1/procurement/purchase-orders/:id/close',
    url: (ids) => `/api/v1/procurement/purchase-orders/${ids.poId}/close`,
    body: () => ({ version: 1 }),
  },
  {
    method: 'patch',
    methodUpper: 'PATCH',
    path: '/api/v1/rbac/users/:id/role',
    url: (ids) => `/api/v1/rbac/users/${ids.pmUserIdA}/role`,
    body: () => ({ role: 'analyst' }),
  },
];

describe('Tenant Isolation Suite (every :id route x other org -> 404)', () => {
  let app;
  let tokenB;
  let ids;

  beforeEach(async () => {
    app = createApp({ config: loadConfig(process.env) });

    const regA = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Tenant Alpha',
      name: 'Alpha Owner',
      email: 'alpha@tenant.test',
      password: 'StrongPassword123!',
    });
    const tokenA = regA.body.data.accessToken;

    const invA = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ email: 'pm-alpha@tenant.test', role: 'procurement_manager' });
    const acceptA = await request(app).post('/api/v1/auth/accept-invite').send({
      token: invA.body.data.inviteToken,
      name: 'Alpha PM',
      password: 'StrongPassword123!',
    });
    const pmTokenA = acceptA.body.data.accessToken;

    const regB = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Tenant Beta',
      name: 'Beta Owner',
      email: 'beta@tenant.test',
      password: 'StrongPassword123!',
    });
    tokenB = regB.body.data.accessToken;

    const whA = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        code: 'WH-A1',
        name: 'Alpha Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 1000,
      });

    const supA = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        code: 'SUP-A1',
        name: 'Alpha Sup',
        category: 'packaging',
        contact: { name: 'Ali', email: 'ali@alphasup.test' },
        leadTimeDays: 3,
      });

    const prodA = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        sku: 'SKU-A1',
        name: 'Alpha Item',
        category: 'packaging',
        unit: 'unit',
        unitCostPaise: 1000,
        reorderPoint: 5,
        safetyStock: 2,
      });

    const reqA = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        warehouseId: whA.body.data._id,
        supplierId: supA.body.data._id,
        submit: true,
        items: [{ productId: prodA.body.data._id, quantity: 5 }],
      });

    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqA.body.data._id}/approve`)
      .set('Authorization', `Bearer ${pmTokenA}`)
      .send({ version: 1 });

    const poA = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqA.body.data._id}/convert-to-po`)
      .set('Authorization', `Bearer ${pmTokenA}`)
      .send({
        version: 2,
        supplierId: supA.body.data._id,
        expectedDeliveryDate: new Date(Date.now() + 86400000).toISOString(),
      });

    ids = {
      whId: whA.body.data._id,
      supId: supA.body.data._id,
      prodId: prodA.body.data._id,
      reqId: reqA.body.data._id,
      poId: poA.body.data._id,
      pmUserIdA: acceptA.body.data.user.id,
    };
  });

  it.each(ISOLATION_CASES)(
    '$methodUpper $path from another org -> 404',
    async ({ method, url, body }) => {
      const reqCall = request(app)[method](url(ids)).set('Authorization', `Bearer ${tokenB}`);
      const res = body ? await reqCall.send(body(ids)) : await reqCall;
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
  );
});

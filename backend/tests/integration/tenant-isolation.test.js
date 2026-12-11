import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';

describe('Tenant Isolation Suite (every :id route x other org -> 404)', () => {
  it('returns 404 on every :id route when accessed by another organization', async () => {
    const app = createApp({ config: loadConfig(process.env) });

    // Org A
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
    const pmUserIdA = acceptA.body.data.user.id;

    // Org B
    const regB = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Tenant Beta',
      name: 'Beta Owner',
      email: 'beta@tenant.test',
      password: 'StrongPassword123!',
    });
    const tokenB = regB.body.data.accessToken;

    // Create Org A resources
    const whA = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        code: 'WH-A1',
        name: 'Alpha Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 1000,
      });
    const whId = whA.body.data._id;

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
    const supId = supA.body.data._id;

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
    const prodId = prodA.body.data._id;

    const reqA = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        warehouseId: whId,
        supplierId: supId,
        submit: true,
        items: [{ productId: prodId, quantity: 5 }],
      });
    const reqId = reqA.body.data._id;

    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqId}/approve`)
      .set('Authorization', `Bearer ${pmTokenA}`)
      .send({ version: 1 });

    const poA = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqId}/convert-to-po`)
      .set('Authorization', `Bearer ${pmTokenA}`)
      .send({
        version: 2,
        supplierId: supId,
        expectedDeliveryDate: new Date(Date.now() + 86400000).toISOString(),
      });
    const poId = poA.body.data._id;

    // Org B attempts every :id route belonging to Org A -> ALL MUST RETURN 404
    const checks = [
      ['get', `/api/v1/warehouses/${whId}`],
      ['patch', `/api/v1/warehouses/${whId}`, { name: 'Hijack' }],
      ['delete', `/api/v1/warehouses/${whId}`],

      ['get', `/api/v1/suppliers/${supId}`],
      ['patch', `/api/v1/suppliers/${supId}`, { name: 'Hijack' }],
      ['delete', `/api/v1/suppliers/${supId}`],

      ['get', `/api/v1/products/${prodId}`],
      ['patch', `/api/v1/products/${prodId}`, { name: 'Hijack' }],
      ['delete', `/api/v1/products/${prodId}`],

      ['get', `/api/v1/procurement/requisitions/${reqId}`],
      ['post', `/api/v1/procurement/requisitions/${reqId}/submit`, { version: 1 }],
      ['post', `/api/v1/procurement/requisitions/${reqId}/approve`, { version: 1 }],
      ['post', `/api/v1/procurement/requisitions/${reqId}/reject`, { version: 1 }],
      [
        'post',
        `/api/v1/procurement/requisitions/${reqId}/convert-to-po`,
        { version: 1, supplierId: supId, expectedDeliveryDate: new Date().toISOString() },
      ],

      ['get', `/api/v1/procurement/purchase-orders/${poId}`],
      [
        'post',
        `/api/v1/procurement/purchase-orders/${poId}/receive`,
        { version: 1, items: [{ productId: prodId, quantityReceived: 1 }] },
      ],
      ['post', `/api/v1/procurement/purchase-orders/${poId}/close`, { version: 1 }],

      ['patch', `/api/v1/rbac/users/${pmUserIdA}/role`, { role: 'analyst' }],
    ];

    for (const [method, path, body] of checks) {
      const reqCall = request(app)[method](path).set('Authorization', `Bearer ${tokenB}`);
      const res = body ? await reqCall.send(body) : await reqCall;
      expect(res.status, `${method.toUpperCase()} ${path} should return 404`).toBe(404);
    }
  });
});

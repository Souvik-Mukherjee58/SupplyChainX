import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';

async function registerOrg(app, suffix) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Org ${suffix}`,
      name: `Owner ${suffix}`,
      email: `owner-${suffix}@test.local`,
      password: 'StrongPassword123!',
    });
  return {
    token: res.body.data.accessToken,
    orgId: res.body.data.user.orgId,
  };
}

describe('Master Data: Warehouses, Suppliers, Products (1.5)', () => {
  it('creates, lists, updates, and deletes warehouses scoped by org', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const orgA = await registerOrg(app, 'wh-a');
    const orgB = await registerOrg(app, 'wh-b');

    const createRes = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        code: 'WH-BLR-01',
        name: 'Bengaluru Central Hub',
        location: {
          city: 'Bengaluru',
          state: 'KA',
          country: 'IN',
          address: 'Peenya Industrial Area',
        },
        capacityUnits: 10000,
      });

    expect(createRes.status).toBe(201);
    const whId = createRes.body.data._id;
    expect(createRes.body.data.orgId).toBe(orgA.orgId);

    // Same code in another org is allowed
    const createB = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${orgB.token}`)
      .send({
        code: 'WH-BLR-01',
        name: 'Org B Hub',
        location: { city: 'Mumbai', state: 'MH', country: 'IN' },
        capacityUnits: 5000,
      });
    expect(createB.status).toBe(201);

    // Cross-org access returns 404
    const crossGet = await request(app)
      .get(`/api/v1/warehouses/${whId}`)
      .set('Authorization', `Bearer ${orgB.token}`);
    expect(crossGet.status).toBe(404);

    // Update & list
    const patchRes = await request(app)
      .patch(`/api/v1/warehouses/${whId}`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ capacityUnits: 12000 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.capacityUnits).toBe(12000);

    const listRes = await request(app)
      .get('/api/v1/warehouses?page=1&limit=10')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.length).toBe(1);
    expect(listRes.body.meta.total).toBe(1);

    const delRes = await request(app)
      .delete(`/api/v1/warehouses/${whId}`)
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(delRes.status).toBe(200);
  });

  it('creates suppliers with profile, category, contact, and documents metadata', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const orgA = await registerOrg(app, 'sup-a');

    const res = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        code: 'SUP-001',
        name: 'Apex Components Pvt Ltd',
        category: 'electronics',
        contact: { name: 'Ravi', email: 'ravi@apex.test', phone: '+91-9876543210' },
        leadTimeDays: 5,
        documents: [{ name: 'ISO-9001.pdf', docType: 'certification', sizeBytes: 204800 }],
      });

    expect(res.status).toBe(201);
    expect(res.body.data.category).toBe('electronics');
    expect(res.body.data.documents).toHaveLength(1);
    const supId = res.body.data._id;

    const listRes = await request(app)
      .get('/api/v1/suppliers?search=Apex&category=electronics')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(1);

    const patchRes = await request(app)
      .patch(`/api/v1/suppliers/${supId}`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ leadTimeDays: 3 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.leadTimeDays).toBe(3);

    const delRes = await request(app)
      .delete(`/api/v1/suppliers/${supId}`)
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(delRes.status).toBe(200);
  });

  it('validates integer paise and integer quantities on products', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const orgA = await registerOrg(app, 'prod-a');
    const orgB = await registerOrg(app, 'prod-b');

    const supB = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${orgB.token}`)
      .send({
        code: 'SUP-B',
        name: 'Other Org Sup',
        category: 'hardware',
        contact: { name: 'X', email: 'x@b.test' },
        leadTimeDays: 2,
      });

    const badFloat = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        sku: 'SKU-100',
        name: 'Servo Motor',
        category: 'hardware',
        unit: 'unit',
        unitCostPaise: 199.5,
        reorderPoint: 10,
        safetyStock: 5,
      });
    expect(badFloat.status).toBe(400);

    // Cross-org preferredSupplierId rejected with 404
    const crossSupProd = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        sku: 'SKU-101',
        name: 'Servo Motor',
        category: 'hardware',
        unit: 'unit',
        unitCostPaise: 19950,
        reorderPoint: 10,
        safetyStock: 5,
        preferredSupplierId: supB.body.data._id,
      });
    expect(crossSupProd.status).toBe(404);

    const goodProd = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        sku: 'SKU-100',
        name: 'Servo Motor',
        category: 'hardware',
        unit: 'unit',
        unitCostPaise: 19950,
        reorderPoint: 10,
        safetyStock: 5,
      });
    expect(goodProd.status).toBe(201);
    expect(goodProd.body.data.unitCostPaise).toBe(19950);
    const prodId = goodProd.body.data._id;

    const listRes = await request(app)
      .get('/api/v1/products?search=Servo&category=hardware')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(1);

    const patchRes = await request(app)
      .patch(`/api/v1/products/${prodId}`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ reorderPoint: 20 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.reorderPoint).toBe(20);

    const delRes = await request(app)
      .delete(`/api/v1/products/${prodId}`)
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(delRes.status).toBe(200);
  });
});

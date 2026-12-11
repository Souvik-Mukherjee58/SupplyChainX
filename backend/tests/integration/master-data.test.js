import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { AuditLog } from '../../src/modules/audit/model.js';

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

describe('Warehouses (1.5)', () => {
  let app;
  let orgA;
  let orgB;

  beforeEach(async () => {
    app = createApp({ config: loadConfig(process.env) });
    orgA = await registerOrg(app, 'wh-a');
    orgB = await registerOrg(app, 'wh-b');
  });

  it('creates a warehouse and records audit entry', async () => {
    const res = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        code: 'WH-BLR-01',
        name: 'Bengaluru Hub',
        location: { city: 'Bengaluru', state: 'KA', country: 'IN' },
        capacityUnits: 10000,
      });
    expect(res.status).toBe(201);
    expect(res.body.data.orgId).toBe(orgA.orgId);

    const logs = await AuditLog.find({ orgId: orgA.orgId, action: 'warehouse.create' });
    expect(logs).toHaveLength(1);
  });

  it('allows identical warehouse code across separate orgs but rejects duplicate in same org (409)', async () => {
    const payload = {
      code: 'WH-DUP',
      name: 'Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 500,
    };
    const r1 = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send(payload);
    expect(r1.status).toBe(201);

    const rOther = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${orgB.token}`)
      .send(payload);
    expect(rOther.status).toBe(201);

    const rDup = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send(payload);
    expect(rDup.status).toBe(409);
  });

  it('paginates and searches warehouses cleanly', async () => {
    for (let i = 1; i <= 3; i += 1) {
      await request(app)
        .post('/api/v1/warehouses')
        .set('Authorization', `Bearer ${orgA.token}`)
        .send({
          code: `WH-P${i}`,
          name: `Depot ${i}`,
          location: { city: i === 2 ? 'Chennai' : 'Mumbai', country: 'IN' },
          capacityUnits: 100 * i,
        });
    }
    const page1 = await request(app)
      .get('/api/v1/warehouses?page=1&limit=2')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(page1.status).toBe(200);
    expect(page1.body.data).toHaveLength(2);
    expect(page1.body.meta.total).toBe(3);
    expect(page1.body.meta.totalPages).toBe(2);

    const search = await request(app)
      .get('/api/v1/warehouses?search=Chennai')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(search.status).toBe(200);
    expect(search.body.data).toHaveLength(1);
  });

  it('rejects bad ObjectId, bad body, pagination out-of-bounds, and unknown query params with 400', async () => {
    const badId = await request(app)
      .get('/api/v1/warehouses/not-an-id')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(badId.status).toBe(400);

    const badBody = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ code: 'X', capacityUnits: -5 });
    expect(badBody.status).toBe(400);

    const badLimit = await request(app)
      .get('/api/v1/warehouses?limit=500')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(badLimit.status).toBe(400);

    const unknownQuery = await request(app)
      .get('/api/v1/warehouses?unexpected=1')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(unknownQuery.status).toBe(400);
  });

  it('updates and deletes warehouse with audit logs', async () => {
    const created = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        code: 'WH-UPD',
        name: 'Old Name',
        location: { city: 'Delhi', country: 'IN' },
        capacityUnits: 1000,
      });
    const whId = created.body.data._id;

    const patched = await request(app)
      .patch(`/api/v1/warehouses/${whId}`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ capacityUnits: 2500 });
    expect(patched.status).toBe(200);
    expect(patched.body.data.capacityUnits).toBe(2500);

    const deleted = await request(app)
      .delete(`/api/v1/warehouses/${whId}`)
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(deleted.status).toBe(200);

    const logs = await AuditLog.find({ orgId: orgA.orgId, resource: 'warehouses' });
    expect(logs.map((l) => l.action).sort()).toEqual([
      'warehouse.create',
      'warehouse.delete',
      'warehouse.update',
    ]);
  });
});

describe('Suppliers (1.5)', () => {
  let app;
  let orgA;

  beforeEach(async () => {
    app = createApp({ config: loadConfig(process.env) });
    orgA = await registerOrg(app, 'sup-a');
  });

  it('creates supplier with profile, category, contact, and documents metadata + audit entry', async () => {
    const res = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        code: 'SUP-001',
        name: 'Apex Components',
        category: 'electronics',
        contact: { name: 'Ravi', email: 'ravi@apex.test', phone: '+91-9876543210' },
        leadTimeDays: 5,
        documents: [{ name: 'ISO-9001.pdf', docType: 'certification', sizeBytes: 204800 }],
      });
    expect(res.status).toBe(201);
    expect(res.body.data.documents).toHaveLength(1);
    const logs = await AuditLog.find({ orgId: orgA.orgId, action: 'supplier.create' });
    expect(logs).toHaveLength(1);
  });

  it('lists, updates, and deletes suppliers with category filter and audit log', async () => {
    const c = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        code: 'SUP-002',
        name: 'Pack Co',
        category: 'packaging',
        contact: { name: 'Sam', email: 'sam@pack.test' },
        leadTimeDays: 4,
      });
    const supId = c.body.data._id;

    const list = await request(app)
      .get('/api/v1/suppliers?category=packaging')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);

    const upd = await request(app)
      .patch(`/api/v1/suppliers/${supId}`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ leadTimeDays: 2 });
    expect(upd.status).toBe(200);
    expect(upd.body.data.leadTimeDays).toBe(2);

    const del = await request(app)
      .delete(`/api/v1/suppliers/${supId}`)
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(del.status).toBe(200);

    const logs = await AuditLog.find({ orgId: orgA.orgId, resource: 'suppliers' });
    expect(logs).toHaveLength(3);
  });

  it('rejects bad supplier id, bad body, and unknown query params with 400', async () => {
    const badId = await request(app)
      .get('/api/v1/suppliers/bad-id')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(badId.status).toBe(400);

    const badBody = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ code: 'S', contact: { name: 'A', email: 'not-email' }, leadTimeDays: 0 });
    expect(badBody.status).toBe(400);

    const badQuery = await request(app)
      .get('/api/v1/suppliers?foo=bar')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(badQuery.status).toBe(400);
  });
});

describe('Products (1.5)', () => {
  let app;
  let orgA;
  let orgB;

  beforeEach(async () => {
    app = createApp({ config: loadConfig(process.env) });
    orgA = await registerOrg(app, 'prod-a');
    orgB = await registerOrg(app, 'prod-b');
  });

  it('creates product with integer paise and integer quantities + audit log', async () => {
    const res = await request(app)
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
    expect(res.status).toBe(201);
    expect(res.body.data.unitCostPaise).toBe(19950);

    const logs = await AuditLog.find({ orgId: orgA.orgId, action: 'product.create' });
    expect(logs).toHaveLength(1);
  });

  it('rejects float paise, bad ObjectId, and unknown query params with 400', async () => {
    const badFloat = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        sku: 'SKU-FLT',
        name: 'Float Fail',
        category: 'hardware',
        unit: 'unit',
        unitCostPaise: 199.5,
        reorderPoint: 10,
        safetyStock: 5,
      });
    expect(badFloat.status).toBe(400);

    const badId = await request(app)
      .get('/api/v1/products/invalid-id')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(badId.status).toBe(400);

    const badQuery = await request(app)
      .get('/api/v1/products?extra=1')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(badQuery.status).toBe(400);
  });

  it('rejects cross-org preferredSupplierId with 404', async () => {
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

    const res = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        sku: 'SKU-XORG',
        name: 'Cross Ref',
        category: 'hardware',
        unit: 'unit',
        unitCostPaise: 1000,
        reorderPoint: 5,
        safetyStock: 2,
        preferredSupplierId: supB.body.data._id,
      });
    expect(res.status).toBe(404);
  });

  it('lists, updates, and deletes products with audit entries', async () => {
    const c = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({
        sku: 'SKU-CRUD',
        name: 'Valve',
        category: 'hydraulics',
        unit: 'unit',
        unitCostPaise: 5000,
        reorderPoint: 10,
        safetyStock: 5,
      });
    const prodId = c.body.data._id;

    const list = await request(app)
      .get('/api/v1/products?search=Valve&category=hydraulics')
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);

    const upd = await request(app)
      .patch(`/api/v1/products/${prodId}`)
      .set('Authorization', `Bearer ${orgA.token}`)
      .send({ reorderPoint: 20 });
    expect(upd.status).toBe(200);
    expect(upd.body.data.reorderPoint).toBe(20);

    const del = await request(app)
      .delete(`/api/v1/products/${prodId}`)
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(del.status).toBe(200);

    const logs = await AuditLog.find({ orgId: orgA.orgId, resource: 'products' });
    expect(logs).toHaveLength(3);
  });
});

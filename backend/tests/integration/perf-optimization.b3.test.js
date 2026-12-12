import { describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { InventoryBalance } from '../../src/modules/inventory/model.js';
import { Warehouse } from '../../src/modules/warehouses/model.js';
import { Product } from '../../src/modules/products/model.js';
import { inventoryService } from '../../src/modules/inventory/service.js';

function createFakeRedisHashClient() {
  const store = new Map();
  let nowMs = 1_700_000_000_000;
  let gets = 0;
  let sets = 0;
  let dels = 0;
  let lastTtl = null;

  function purgeIfExpired(key) {
    const entry = store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && nowMs >= entry.expiresAt) {
      store.delete(key);
      return null;
    }
    return entry;
  }

  return {
    status: 'ready',
    advanceSeconds: (sec) => {
      nowMs += sec * 1000;
    },
    hasKey: (key) => Boolean(purgeIfExpired(key)),
    stats: () => ({ gets, sets, dels, lastTtl }),
    async call() {
      return 'OK';
    },
    async hget(key, field) {
      gets += 1;
      const entry = purgeIfExpired(key);
      return entry ? (entry.fields.get(field) ?? null) : null;
    },
    async hset(key, field, value) {
      sets += 1;
      let entry = purgeIfExpired(key);
      if (!entry) {
        entry = { fields: new Map(), expiresAt: null };
        store.set(key, entry);
      }
      entry.fields.set(field, value);
      return 1;
    },
    async expire(key, ttlSec) {
      lastTtl = ttlSec;
      const entry = store.get(key);
      if (entry) entry.expiresAt = nowMs + ttlSec * 1000;
      return entry ? 1 : 0;
    },
    async del(key) {
      dels += 1;
      store.delete(key);
      return 1;
    },
  };
}

function hasIxScan(plan) {
  if (!plan) return false;
  if (plan.stage === 'IXSCAN') return true;
  if (plan.inputStage && hasIxScan(plan.inputStage)) return true;
  if (Array.isArray(plan.inputStages)) return plan.inputStages.some(hasIxScan);
  return false;
}

describe('B3/F5 Query Plan, DB Pagination & Dashboard Cache Invalidation', () => {
  it('uses IXSCAN with bounded docsExamined for paginated inventory balances and handles lowStockOnly', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const wh = await Warehouse.create({
      orgId,
      code: 'WH-B3-1',
      name: 'Perf Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 5000,
    });

    const prods = await Product.insertMany(
      Array.from({ length: 30 }, (_, i) => ({
        orgId,
        sku: `B3-SKU-${i}`,
        name: `Perf Part ${i}`,
        category: 'parts',
        unitCostPaise: 1000,
        reorderPoint: 20,
        safetyStock: 10,
      }))
    );

    await InventoryBalance.insertMany(
      prods.map((p, i) => ({
        orgId,
        productId: p._id,
        warehouseId: wh._id,
        quantity: i < 5 ? 5 : 100,
        totalValuePaise: (i < 5 ? 5 : 100) * 1000,
        avgCostPaise: 1000,
      }))
    );

    await InventoryBalance.syncIndexes();
    const exp = await InventoryBalance.find({ orgId })
      .sort({ updatedAt: -1 })
      .limit(10)
      .explain('executionStats');
    expect(hasIxScan(exp.queryPlanner?.winningPlan)).toBe(true);
    expect(exp.executionStats.totalDocsExamined).toBeLessThanOrEqual(10);

    const page1 = await inventoryService.listBalances({
      orgId: orgId.toString(),
      page: 1,
      limit: 10,
      lowStockOnly: false,
    });
    expect(page1.items).toHaveLength(10);
    expect(page1.meta.total).toBe(30);

    const lowOnly = await inventoryService.listBalances({
      orgId: orgId.toString(),
      page: 1,
      limit: 10,
      lowStockOnly: true,
    });
    expect(lowOnly.items).toHaveLength(5);
    expect(lowOnly.meta.total).toBe(5);
    expect(lowOnly.items.every((item) => item.isLowStock)).toBe(true);
  });

  it('F5 invalidates dashboard cache ONLY for the mutating org across receipt, issue, transfer, and PO changes, and respects 15s TTL', async () => {
    const fakeRedis = createFakeRedisHashClient();
    const app = createApp({ config: loadConfig(process.env) });
    app.locals.redisClient = fakeRedis;

    const regA = await request(app).post('/api/v1/auth/register').send({
      orgName: 'F5 Org A',
      name: 'Owner A',
      email: 'f5a@test.dev',
      password: 'StrongPassword123!',
    });
    const regB = await request(app).post('/api/v1/auth/register').send({
      orgName: 'F5 Org B',
      name: 'Owner B',
      email: 'f5b@test.dev',
      password: 'StrongPassword123!',
    });
    const tokA = regA.body.data.accessToken;
    const tokB = regB.body.data.accessToken;
    const keyA = `scx:dash:${regA.body.data.user.orgId}`;
    const keyB = `scx:dash:${regB.body.data.user.orgId}`;

    // Invite approver in Org A for PO lifecycle test
    const invA = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${tokA}`)
      .send({ email: 'approver-f5@test.dev', role: 'procurement_manager' });
    const pmA = await request(app).post('/api/v1/auth/accept-invite').send({
      token: invA.body.data.inviteToken,
      name: 'Approver A',
      password: 'StrongPassword123!',
    });
    const pmTokA = pmA.body.data.accessToken;

    const whA1 = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        code: 'WHA1',
        name: 'Hub A1',
        location: { city: 'Delhi', country: 'IN' },
        capacityUnits: 500,
      });
    const whA2 = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        code: 'WHA2',
        name: 'Hub A2',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 500,
      });
    const supA = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        code: 'SUP-F5',
        name: 'F5 Supplier',
        category: 'parts',
        contact: { name: 'Rao', email: 'rao@f5.test' },
      });
    const prodA = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        sku: 'SKU-F5',
        name: 'Bolt F5',
        category: 'parts',
        unitCostPaise: 500,
        reorderPoint: 2,
      });

    // Populate both Org A and Org B caches
    await request(app).get('/api/v1/dashboard/summary').set('Authorization', `Bearer ${tokA}`);
    await request(app).get('/api/v1/dashboard/summary').set('Authorization', `Bearer ${tokB}`);
    expect(fakeRedis.hasKey(keyA)).toBe(true);
    expect(fakeRedis.hasKey(keyB)).toBe(true);
    expect(fakeRedis.stats().lastTtl).toBe(15);

    // 1. Receipt invalidates Org A ONLY (Org B stays cached)
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        type: 'receipt',
        productId: prodA.body.data._id,
        warehouseId: whA1.body.data._id,
        quantity: 20,
      });
    expect(fakeRedis.hasKey(keyA)).toBe(false);
    expect(fakeRedis.hasKey(keyB)).toBe(true);

    // Re-warm Org A -> 10,000 paise
    const afterRec = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${tokA}`);
    expect(afterRec.body.data.inventoryValuePaise).toBe(10000);
    expect(fakeRedis.hasKey(keyA)).toBe(true);

    // 2. Issue invalidates Org A ONLY -> 6,000 paise
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        type: 'issue',
        productId: prodA.body.data._id,
        warehouseId: whA1.body.data._id,
        quantity: 8,
      });
    expect(fakeRedis.hasKey(keyA)).toBe(false);
    expect(fakeRedis.hasKey(keyB)).toBe(true);
    const afterIss = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${tokA}`);
    expect(afterIss.body.data.inventoryValuePaise).toBe(6000);

    // 3. Transfer invalidates Org A ONLY (cross-warehouse atomic transfer)
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        type: 'transfer',
        productId: prodA.body.data._id,
        warehouseId: whA1.body.data._id,
        destinationWarehouseId: whA2.body.data._id,
        quantity: 4,
      });
    expect(fakeRedis.hasKey(keyA)).toBe(false);
    expect(fakeRedis.hasKey(keyB)).toBe(true);

    // 4. PO conversion -> re-warm -> openPosCount = 1 -> Goods Receipt -> Close -> invalidates Org A only
    const reqA = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${tokA}`)
      .send({
        warehouseId: whA1.body.data._id,
        supplierId: supA.body.data._id,
        submit: true,
        items: [{ productId: prodA.body.data._id, quantity: 5, unitCostPaise: 500 }],
      });
    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqA.body.data._id}/approve`)
      .set('Authorization', `Bearer ${pmTokA}`)
      .send({ version: 1 });
    await request(app).get('/api/v1/dashboard/summary').set('Authorization', `Bearer ${tokA}`);
    expect(fakeRedis.hasKey(keyA)).toBe(true);

    const poRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqA.body.data._id}/convert-to-po`)
      .set('Authorization', `Bearer ${pmTokA}`)
      .send({
        version: 2,
        supplierId: supA.body.data._id,
        expectedDeliveryDate: new Date(Date.now() + 5 * 86400000).toISOString(),
      });
    expect(poRes.status).toBe(201);
    expect(fakeRedis.hasKey(keyA)).toBe(false);
    expect(fakeRedis.hasKey(keyB)).toBe(true);
    const dashOpenPo = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${tokA}`);
    expect(dashOpenPo.body.data.openPosCount).toBe(1);

    const recRes = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${poRes.body.data._id}/receive`)
      .set('Authorization', `Bearer ${tokA}`)
      .send({ version: 1, items: [{ productId: prodA.body.data._id, quantityReceived: 5 }] });
    expect(recRes.status).toBe(201);
    expect(fakeRedis.hasKey(keyA)).toBe(false);
    expect(fakeRedis.hasKey(keyB)).toBe(true);

    // 5. Strict 15s TTL enforcement: hit at +14s, miss/expire at +16s (no stale reads > TTL)
    await request(app).get('/api/v1/dashboard/summary').set('Authorization', `Bearer ${tokA}`);
    expect(fakeRedis.hasKey(keyA)).toBe(true);
    fakeRedis.advanceSeconds(14);
    expect(fakeRedis.hasKey(keyA)).toBe(true);
    fakeRedis.advanceSeconds(2);
    expect(fakeRedis.hasKey(keyA)).toBe(false);
    const staleAfterTtl = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${tokA}`);
    expect(staleAfterTtl.status).toBe(200);
    expect(fakeRedis.hasKey(keyA)).toBe(true);
  });
});

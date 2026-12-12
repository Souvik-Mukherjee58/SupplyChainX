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
  let gets = 0;
  let sets = 0;
  let dels = 0;
  return {
    status: 'ready',
    stats: () => ({ gets, sets, dels }),
    async call() {
      return 'OK';
    },
    async hget(key, field) {
      gets += 1;
      return store.get(key)?.get(field) ?? null;
    },
    async hset(key, field, value) {
      sets += 1;
      if (!store.has(key)) store.set(key, new Map());
      store.get(key).set(field, value);
      return 1;
    },
    async expire() {
      return 1;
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

describe('B3 Query Plan, DB Pagination & Dashboard Cache Invalidation', () => {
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

  it('caches GET /dashboard/summary in Redis and invalidates on inventory movement commit', async () => {
    const fakeRedis = createFakeRedisHashClient();
    const app = createApp({ config: loadConfig(process.env) });
    app.locals.redisClient = fakeRedis;

    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'B3 Cache Org',
      name: 'Owner',
      email: 'b3cache@test.dev',
      password: 'StrongPassword123!',
    });
    const tok = reg.body.data.accessToken;

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        code: 'WH-C1',
        name: 'Cache Hub',
        location: { city: 'Delhi', country: 'IN' },
        capacityUnits: 100,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        sku: 'SKU-C1',
        name: 'Cache Bolt',
        category: 'parts',
        unitCostPaise: 500,
        reorderPoint: 10,
      });

    // 1st summary -> cache miss + populate
    const d1 = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${tok}`);
    expect(d1.status).toBe(200);
    expect(d1.body.data.inventoryValuePaise).toBe(0);
    expect(fakeRedis.stats().sets).toBe(1);

    // 2nd summary -> cache hit
    const d2 = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${tok}`);
    expect(d2.status).toBe(200);
    expect(d2.body.data.inventoryValuePaise).toBe(0);
    expect(fakeRedis.stats().gets).toBe(2);

    // Mutate inventory -> invalidates dashboard cache -> next read reflects 10 * 500 = 5000 paise
    const mov = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        type: 'receipt',
        productId: prod.body.data._id,
        warehouseId: wh.body.data._id,
        quantity: 10,
      });
    expect(mov.status).toBe(201);
    expect(fakeRedis.stats().dels).toBeGreaterThanOrEqual(1);

    const d3 = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${tok}`);
    expect(d3.status).toBe(200);
    expect(d3.body.data.inventoryValuePaise).toBe(5000);
  });
});

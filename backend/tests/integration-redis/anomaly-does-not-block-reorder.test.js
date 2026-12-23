// Purpose: End to end with Redis: with the ML anomaly endpoint down, the real relay and worker still draft the reorder from a low-stock movement.
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { Requisition } from '../../src/modules/procurement/model.js';
import { OutboxEvent } from '../../src/queues/models.js';
import { createRetryPolicy } from '../../src/queues/retryPolicy.js';
import { createWorkerRuntime } from '../../src/worker.js';

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';

const mlDown = /** @type {any} */ (
  async (/** @type {string} */ url) => {
    if (String(url).includes('/predict/inventory-anomaly')) throw new Error('connect ECONNREFUSED');
    return { ok: false, status: 503, json: async () => ({}) };
  }
);

describe('ML anomaly scoring down', () => {
  it('the anomaly check is dead-lettered and the reorder is still drafted', async () => {
    const config = { ...loadConfig({ ...process.env, REDIS_URL }) };
    const app = createApp({ config });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'ML Down Org',
        name: 'Owner',
        email: `mldown-${Date.now()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const orgId = reg.body.data.user.orgId;
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({
        code: 'WH-M',
        name: 'ML Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 500,
      });
    const prod = await request(app).post('/api/v1/products').set(auth).send({
      sku: 'SKU-M',
      name: 'Seal',
      category: 'parts',
      unitCostPaise: 300,
      reorderPoint: 10,
      safetyStock: 5,
    });
    const ids = { warehouseId: wh.body.data._id, productId: prod.body.data._id };
    await request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .send({ type: 'receipt', ...ids, quantity: 12 });
    await request(app)
      .post('/api/v1/inventory/movements')
      .set(auth)
      .send({ type: 'issue', ...ids, quantity: 5 });

    // ML outages are retried for about half an hour in production (F8, retryPolicy.js); a
    // scaled-down window lets the check exhaust its retries and be dead-lettered within the test.
    const retryPolicy = createRetryPolicy({
      dependency: { baseDelayMs: 50, maxDelayMs: 100, maxAttempts: 3 },
    });
    const runtime = createWorkerRuntime({
      config,
      fetchImpl: mlDown,
      pollIntervalMs: 50,
      retryPolicy,
    });
    try {
      // Wait for both outcomes: they are independent, so either may come first.
      const deadline = Date.now() + 20000;
      let drafted = 0;
      let deadLettered = 0;
      while ((drafted === 0 || deadLettered === 0) && Date.now() < deadline) {
        drafted = await Requisition.countDocuments({ orgId, source: 'auto_reorder' });
        deadLettered = await OutboxEvent.countDocuments({
          orgId,
          eventType: 'inventory.anomaly_check',
          status: 'DEAD_LETTER',
        });
        await new Promise((r) => setTimeout(r, 150));
      }
      expect(drafted).toBe(1);
      expect(deadLettered).toBeGreaterThanOrEqual(1);
    } finally {
      await runtime.close();
    }
  }, 30000);
});

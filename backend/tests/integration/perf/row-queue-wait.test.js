// Purpose: overnight-6 P2 (measure first). Every stock movement records how long it waited in its balance row's queue (J2), so contention under load can be read from /metrics: a movement behind another on the same row waits, one alone does not.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { metricsRegistry } from '../../../src/observability/metrics.js';
import { setupPoForOrg } from '../helpers/poFixture.js';

async function waits() {
  const metric = await metricsRegistry
    .getSingleMetric('supplychainx_row_queue_wait_seconds')
    ?.get();
  const value = (/** @type {string} */ suffix) =>
    metric?.values.find((v) => v.metricName === `supplychainx_row_queue_wait_seconds${suffix}`)
      ?.value ?? 0;
  return { count: value('_count'), sum: value('_sum') };
}

describe('row queue wait (P2)', () => {
  it('records each movement’s wait for its balance row', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const org = await setupPoForOrg(app, `p2-${crypto.randomUUID()}@q.test`, 'P2 Org');
    const auth = { Authorization: `Bearer ${org.token}` };
    const warehouseId = (await request(app).get('/api/v1/warehouses').set(auth)).body.data[0]._id;
    const productId = (await request(app).get('/api/v1/products').set(auth)).body.data[0]._id;
    const move = () =>
      request(app)
        .post('/api/v1/inventory/movements')
        .set(auth)
        .send({ type: 'receipt', productId, warehouseId, quantity: 1, unitCostPaise: 100 });
    const before = await waits();
    const results = await Promise.all([move(), move(), move()]);
    expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
    const after = await waits();
    expect(after.count - before.count).toBe(3);
    // Three on one row: the second and third waited for the ones ahead of them.
    expect(after.sum - before.sum).toBeGreaterThan(0);
  });
});

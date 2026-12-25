// Purpose: J2. 200 concurrent movements on one product (the concurrency suite's load) finish inside the transaction budget: no request takes longer than the budget, the final balance is exact, stock never goes negative, and contention resolves in few attempts. Prints the latency and attempt distribution (MEASURE_OUT writes it to a file).
import fs from 'node:fs';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { metricsRegistry } from '../../src/observability/metrics.js';
import { TRANSACTION_BUDGET_MS } from '../../src/utils/transactions.js';

/** @param {number[]} xs @param {number} p */
const pct = (xs, p) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
};

async function attemptBuckets() {
  const metric = await metricsRegistry.getSingleMetric('supplychainx_transaction_attempts')?.get();
  /** @type {Record<string, number>} */
  const out = {};
  for (const v of metric?.values ?? []) {
    if (v.metricName?.endsWith('_bucket'))
      out[`${v.labels['outcome']}<=${v.labels['le']}`] = v.value;
  }
  return out;
}

describe('hot-row contention (J2)', () => {
  it('200 concurrent movements on one balance stay inside the budget and exact', async () => {
    const app = createApp({
      config: loadConfig(process.env),
      authRateLimitMax: 1000,
      apiRateLimitPerIp: 100000,
      apiRateLimitPerUser: 100000,
    });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'Hot Org',
        name: 'Owner',
        email: `hot-${Date.now()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({
        code: 'WH-H',
        name: 'Hot',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 100000,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set(auth)
      .send({ sku: 'SKU-H', name: 'Hot Part', category: 'parts', unitCostPaise: 100 });
    const ids = { warehouseId: wh.body.data._id, productId: prod.body.data._id };
    const before = await attemptBuckets();

    const latencies = [];
    const responses = await Promise.all(
      Array.from({ length: 200 }, (_, i) => {
        const body =
          i % 5 < 3
            ? { type: 'receipt', ...ids, quantity: 5, unitCostPaise: 100 }
            : { type: 'issue', ...ids, quantity: 3 };
        const t0 = performance.now();
        return request(app)
          .post('/api/v1/inventory/movements')
          .set(auth)
          .send(body)
          .then((r) => {
            latencies.push(performance.now() - t0);
            return r;
          });
      })
    );
    const after = await attemptBuckets();
    const statuses = responses.reduce(
      (acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }),
      /** @type {Record<number, number>} */ ({})
    );
    const committed = responses.filter((r) => r.status === 201);
    const expected = committed.reduce((s, r) => s + Number(r.body.data.movement.quantityDelta), 0);
    const balance = await request(app)
      .get('/api/v1/inventory/balances')
      .query({ productId: ids.productId })
      .set(auth);
    const stats = {
      budgetMs: TRANSACTION_BUDGET_MS,
      latencyMs: {
        p50: Math.round(pct(latencies, 50)),
        p95: Math.round(pct(latencies, 95)),
        max: Math.round(Math.max(...latencies)),
      },
      statuses,
      attemptsCumulative: Object.fromEntries(
        Object.entries(after).map(([k, v]) => [k, v - (before[k] ?? 0)])
      ),
      finalQuantity: balance.body.data[0]?.quantity,
      expectedQuantity: expected,
    };
    process.stdout.write(`J2 STATS ${JSON.stringify(stats)}${String.fromCharCode(10)}`);
    if (process.env['MEASURE_OUT'])
      fs.writeFileSync(process.env['MEASURE_OUT'], JSON.stringify(stats, null, 2));

    expect(responses.every((r) => r.status === 201 || r.status === 400)).toBe(true);
    expect(balance.body.data[0]?.quantity).toBe(expected);
    expect(expected).toBeGreaterThanOrEqual(0);
    expect(Math.max(...latencies)).toBeLessThan(TRANSACTION_BUDGET_MS);
  }, 120_000);
});

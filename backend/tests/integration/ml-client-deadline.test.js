// Purpose: H4 (audit A15). One deadline covers the whole ML call, body included, and cancels the request when it expires; an ML answer that is truncated, not JSON, or breaks the contract is an ML failure (502, counted in metrics), never a 400; a worker sees all of these as retryable dependency failures (F8).
import http from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { metricsRegistry } from '../../src/observability/metrics.js';
import { callAnomalyMlService } from '../../src/workflows/anomalyFeatureHelpers.js';

const DEADLINE_MS = 300;
const VALID_FORECAST = {
  sku: 'SKU-H4',
  horizonDays: 14,
  granularity: 'weekly',
  modelName: 'demand_forecast',
  modelVersion: 'v1',
  algorithm: 'xgboost',
  isBaseline: false,
  metrics: {},
  totalPredictedQty: 12,
  forecast: [],
  featureContributions: [],
  status: 'ok',
  historyWeeks: 10,
  method: 'model',
  stratum: 'medium',
  leadTimeDemand: null,
};

/** How the fake ML server answers the next request. */
/** @type {'slow_body' | 'truncated' | 'dropped' | 'invalid_json' | 'schema_mismatch' | 'valid'} */
let mode = 'valid';
let closedEarly = 0;
/** @type {http.Server} */
let server;
let mlUrl = '';

beforeAll(async () => {
  server = http.createServer((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      res.on('close', () => {
        if (!res.writableFinished) closedEarly += 1;
      });
      const json = JSON.stringify(VALID_FORECAST);
      if (mode === 'slow_body') {
        // Headers at once, then the body a byte at a time, far slower than the deadline.
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': json.length });
        let i = 0;
        const tick = setInterval(() => {
          if (res.destroyed || i >= json.length) return clearInterval(tick);
          res.write(json[i]);
          i += 1;
        }, 100);
        return undefined;
      }
      if (mode === 'dropped') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': json.length });
        res.write(json.slice(0, 20));
        return setTimeout(() => res.destroy(), 10);
      }
      const body = {
        truncated: json.slice(0, json.length - 15),
        invalid_json: '<html>502 Bad Gateway</html>',
        schema_mismatch: JSON.stringify({ ...VALID_FORECAST, totalPredictedQty: 'twelve' }),
        valid: json,
      }[mode];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(body);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  mlUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(() => resolve(undefined)));
});

const config = () =>
  loadConfig({
    ...process.env,
    ML_SERVICE_URL: mlUrl,
    ML_INTERNAL_TOKEN: 'internal-token',
    ML_TIMEOUT_MS: String(DEADLINE_MS),
  });

/** @type {import('express').Express} */
let app;
/** @type {Record<string, string>} */
let auth;
/** @type {string} */
let productId;

beforeEach(async () => {
  mode = 'valid';
  closedEarly = 0;
  app = createApp({ config: config(), fetchImpl: globalThis.fetch });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'H4 Org',
      name: 'Owner',
      email: `h4-${Date.now()}-${Math.random()}@test.dev`,
      password: 'StrongPassword123!',
    });
  auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const prod = await request(app)
    .post('/api/v1/products')
    .set(auth)
    .send({ sku: 'SKU-H4', name: 'H4 Part', category: 'parts', unitCostPaise: 100 });
  productId = prod.body.data._id;
});

const forecast = () =>
  request(app).post('/api/v1/forecast/demand').set(auth).send({ productId, horizonDays: 14 });

/** @param {string} reason */
async function badResponseCount(reason) {
  const metric = await metricsRegistry
    .getSingleMetric('supplychainx_ml_bad_responses_total')
    ?.get();
  return (
    metric?.values.find(
      (v) => v.labels['model'] === 'demand_forecast' && v.labels['reason'] === reason
    )?.value ?? 0
  );
}

describe('ML client deadline (H4)', () => {
  it('a body slower than the deadline fails at the deadline, and the request is cancelled', async () => {
    mode = 'slow_body';
    const started = Date.now();
    const res = await forecast();
    const elapsed = Date.now() - started;
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('ML_SERVICE_UNAVAILABLE');
    // The body would take ~30 s; the whole call stops near the deadline.
    expect(elapsed).toBeLessThan(DEADLINE_MS + 1500);
    await new Promise((r) => setTimeout(r, 150));
    expect(closedEarly).toBe(1);
  });

  it('a connection dropped mid-body is an outage (503), not a client error', async () => {
    mode = 'dropped';
    const res = await forecast();
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('ML_SERVICE_UNAVAILABLE');
  });
});

describe('ML answers that are not valid (H4)', () => {
  it.each([
    ['truncated JSON', 'truncated', 'invalid_json'],
    ['a body that is not JSON', 'invalid_json', 'invalid_json'],
    ['JSON that breaks the contract', 'schema_mismatch', 'schema_mismatch'],
  ])('%s is a 502 ML error, counted by reason', async (_label, answer, reason) => {
    mode = /** @type {typeof mode} */ (answer);
    const before = await badResponseCount(reason);
    const res = await forecast();
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('ML_SERVICE_ERROR');
    expect(res.body.error.details).toMatchObject({ reason });
    expect(await badResponseCount(reason)).toBe(before + 1);
  });

  it('a valid answer still works', async () => {
    const res = await forecast();
    expect(res.status).toBe(200);
    expect(res.body.data.totalPredictedQty).toBe(12);
  });
});

describe('the retry policy sees these as dependency failures (H4, F8)', () => {
  const features = /** @type {any} */ ({ absQty: 3, qtyToAvgRatio: 1, qtyZVsProduct: 0 });

  it.each([['slow_body'], ['dropped'], ['truncated'], ['invalid_json'], ['schema_mismatch']])(
    '%s is a retryable ML dependency error in a worker',
    async (answer) => {
      mode = /** @type {typeof mode} */ (answer);
      const err = await callAnomalyMlService({
        config: config(),
        fetchImpl: globalThis.fetch,
        features,
      }).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).toMatchObject({ retryable: true, dependency: 'ml' });
    }
  );
});

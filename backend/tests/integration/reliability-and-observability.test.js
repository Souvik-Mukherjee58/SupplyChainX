import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { createRedisRateLimiter } from '../../src/middleware/redisRateLimit.js';
import { checkMlReady } from '../../src/utils/httpFetch.js';
import { withTransaction } from '../../src/utils/transactions.js';
import { createGracefulShutdown } from '../../src/utils/gracefulShutdown.js';
import { runOutboxEventsInline } from '../../src/workflows/outboxRunner.js';
import { OutboxEvent } from '../../src/queues/models.js';

describe('B1 Observability, B5 Failure Injection & B6 Reliability', () => {
  it('exposes Prometheus /metrics only to internal callers and blocks external proxy requests with 403', async () => {
    const config = loadConfig({ ...process.env, METRICS_TOKEN: 'prom-scrape-secret' });
    const app = createApp({ config });

    await request(app).get('/health');

    const forbidden = await request(app).get('/metrics').set('X-Forwarded-For', '203.0.113.10');
    expect(forbidden.status).toBe(403);

    const allowedByToken = await request(app)
      .get('/metrics')
      .set('X-Metrics-Token', 'prom-scrape-secret');
    expect(allowedByToken.status).toBe(200);
    expect(allowedByToken.text).toContain('supplychainx_http_requests_total');
    expect(allowedByToken.text).toContain('supplychainx_http_request_duration_seconds');
    expect(allowedByToken.text).toContain('supplychainx_outbox_pending_total');
    expect(allowedByToken.text).toContain('supplychainx_dlq_size');

    const allowedLoopback = await request(app).get('/metrics');
    expect(allowedLoopback.status).toBe(200);
  });

  it('propagates X-Request-Id from API inventory movement -> OutboxEvent -> ML fetch call', async () => {
    const capturedHeaders = [];
    const mockFetch = async (_url, init) => {
      capturedHeaders.push(init.headers);
      return {
        ok: true,
        json: async () => ({
          isAnomaly: false,
          anomalyScore: -0.1,
          severity: 'normal',
          modelName: 'inventory_anomaly',
          modelVersion: 'v1',
          algorithm: 'robust_zscore',
          totalPredictedQty: 15,
          featureContributions: [],
        }),
      };
    };

    const config = loadConfig(process.env);
    let inlineOutboxRef = [];
    const app = createApp({
      config,
      fetchImpl: mockFetch,
      onOutboxEvents: async (events) => {
        inlineOutboxRef = events;
        await runOutboxEventsInline({ outboxEvents: events, config, fetchImpl: mockFetch });
      },
    });

    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Trace Org',
      name: 'Tracer',
      email: 'trace@b1.test',
      password: 'StrongPassword123!',
    });
    const token = reg.body.data.accessToken;

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'WH-TR',
        name: 'Trace Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 100,
      });

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sku: 'SKU-TR-1',
        name: 'Trace Sensor',
        category: 'iot',
        unitCostPaise: 500,
        reorderPoint: 10,
        safetyStock: 5,
      });

    const movRes = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Request-Id', 'trace-chain-999')
      .send({
        type: 'receipt',
        productId: prod.body.data._id,
        warehouseId: wh.body.data._id,
        quantity: 20,
      });

    expect(movRes.status).toBe(201);
    expect(inlineOutboxRef[0].requestId).toBe('trace-chain-999');
    expect(capturedHeaders.some((h) => h['X-Request-Id'] === 'trace-chain-999')).toBe(true);
  });

  it('B5 Redis down: API stays healthy, rate limiter fails safe, and outbox preserves PENDING events', async () => {
    const brokenRedis = {
      status: 'end',
      call: async () => {
        throw new Error('ECONNREFUSED');
      },
    };
    const limiter = createRedisRateLimiter({
      redisClient: brokenRedis,
      prefix: 'b5_test',
      windowSeconds: 60,
      maxPerIp: 100,
      maxPerUser: 100,
    });

    const nextFn = vi.fn();
    await limiter({ ip: '127.0.0.1', headers: {} }, { setHeader: vi.fn() }, nextFn);
    expect(nextFn).toHaveBeenCalledWith();

    const config = loadConfig(process.env);
    const app = createApp({ config, redisClient: brokenRedis });

    const health = await request(app).get('/health');
    expect(health.status).toBe(200);

    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Redis Down Org',
      name: 'Resilient',
      email: 'redisdown@b5.test',
      password: 'StrongPassword123!',
    });
    expect(reg.status).toBe(201);
    const tok = reg.body.data.accessToken;
    const orgId = reg.body.data.user.orgId;

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        code: 'WH-RD',
        name: 'RD Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 100,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        sku: 'SKU-RD-1',
        name: 'RD Bolt',
        category: 'parts',
        unitCostPaise: 500,
        reorderPoint: 10,
      });

    // Simulate worker/Redis temporarily offline (no inline runner) -> Outbox remains PENDING for recovery
    const mov = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${tok}`)
      .send({
        type: 'receipt',
        productId: prod.body.data._id,
        warehouseId: wh.body.data._id,
        quantity: 25,
      });
    expect(mov.status).toBe(201);
    const pendingCount = await OutboxEvent.countDocuments({ orgId, status: 'PENDING' });
    expect(pendingCount).toBe(1);
  });

  it('B5 & B6 ML timeout/down: enforces hard timeout, falls back to last cached forecast or returns 503', async () => {
    let hangForever = false;
    const mockFetch = (_url, init) => {
      if (hangForever) {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () =>
            reject(init.signal.reason || new Error('Aborted'))
          );
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          sku: 'SKU-TO-1',
          horizonDays: 7,
          granularity: 'weekly',
          modelName: 'demand_forecast',
          modelVersion: 'v-cached',
          algorithm: 'xgboost',
          isBaseline: false,
          metrics: { wape: 0.25 },
          totalPredictedQty: 42,
          forecast: [{ date: '2026-12-20', predictedQty: 42, lowerBound: 35, upperBound: 49 }],
          featureContributions: [],
        }),
      });
    };

    const config = loadConfig({ ...process.env, ML_TIMEOUT_MS: '60' });
    const app = createApp({ config, fetchImpl: mockFetch });

    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Timeout Org',
      name: 'Owner',
      email: 'timeout@b5.test',
      password: 'StrongPassword123!',
    });
    const tok = reg.body.data.accessToken;

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${tok}`)
      .send({ sku: 'SKU-TO-1', name: 'Timed Item', category: 'parts', unitCostPaise: 500 });

    // First call with no cache and ML slow -> 503 without hanging
    hangForever = true;
    const uncachedFail = await request(app)
      .post('/api/v1/forecast/demand')
      .set('Authorization', `Bearer ${tok}`)
      .send({ productId: prod.body.data._id, horizonDays: 7 });
    expect(uncachedFail.status).toBe(503);

    // Succeed once to populate PredictionLog cache
    hangForever = false;
    const freshRes = await request(app)
      .post('/api/v1/forecast/demand')
      .set('Authorization', `Bearer ${tok}`)
      .send({ productId: prod.body.data._id, horizonDays: 7 });
    expect(freshRes.status).toBe(200);
    expect(freshRes.body.data.stale).toBeUndefined();

    // ML hangs again -> API aborts at 60ms and returns cached forecast with stale=true
    hangForever = true;
    const cachedFallback = await request(app)
      .post('/api/v1/forecast/demand')
      .set('Authorization', `Bearer ${tok}`)
      .send({ productId: prod.body.data._id, horizonDays: 7 });
    expect(cachedFallback.status).toBe(200);
    expect(cachedFallback.body.data.stale).toBe(true);
    expect(cachedFallback.body.data.fallback).toBe('last_known_forecast');
    expect(cachedFallback.body.data.totalPredictedQty).toBe(42);
  });

  it('B5 & B6: retries Mongo transient transaction errors cleanly, verifies ML /ready check, and drains graceful shutdown', async () => {
    let attempts = 0;
    // H6: withTransaction drives the explicit transaction API (start, commit, abort).
    let active = false;
    const fakeSession = {
      startTransaction: () => {
        active = true;
      },
      commitTransaction: async () => {
        attempts += 1;
        if (attempts < 3) {
          const err = new Error('WriteConflict');
          err.errorLabels = ['TransientTransactionError'];
          throw err;
        }
        active = false;
      },
      abortTransaction: async () => {
        active = false;
      },
      inTransaction: () => active,
      endSession: async () => {},
    };

    const val = await withTransaction(async () => 'committed-after-retry', {
      baseDelayMs: 5,
      startSessionImpl: async () => fakeSession,
    });
    expect(val).toBe('committed-after-retry');
    expect(attempts).toBe(3);

    // checkMlReady covers 200 vs non-200 -> /ready 503
    await expect(
      checkMlReady('http://ml.local', async () => ({ ok: true, status: 200 }), 500)
    ).resolves.toBe('up');
    await expect(
      checkMlReady('http://ml.local', async () => ({ ok: false, status: 503 }), 500)
    ).rejects.toThrow(/HTTP 503/);

    // Graceful shutdown order test
    const steps = [];
    const onExit = vi.fn();
    const shutdown = createGracefulShutdown({
      io: {
        close: (cb) => {
          steps.push('io');
          cb();
        },
      },
      server: {
        close: (cb) => {
          steps.push('http');
          cb();
        },
      },
      workerRuntime: {
        close: async () => {
          steps.push('worker');
        },
      },
      redisClients: [
        {
          status: 'ready',
          quit: async () => {
            steps.push('redis');
          },
        },
      ],
      disconnectDbFn: async () => {
        steps.push('db');
      },
      onExit,
    });

    await shutdown('SIGTERM');
    await shutdown('SIGTERM'); // idempotent double signal no-op
    expect(steps).toEqual(['io', 'http', 'worker', 'redis', 'db']);
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith(0);
    expect(mongoose.connection.readyState).toBe(1);
  });
});

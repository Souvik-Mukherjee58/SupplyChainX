// Purpose: F10. Liveness (/healthz) never depends on anything; readiness (/ready) fails only when a required dependency (MongoDB, Redis) is down, and reports the ML service as a dependency status, so an ML outage gives 200 "degraded" instead of taking the API out of rotation.
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { checkDbReady } from '../../src/config/db.js';
import { createReadinessCheck } from '../../src/config/readiness.js';
import { loadConfig } from '../../src/config/env.js';

const redisUp = { status: 'ready', ping: async () => 'PONG' };
const redisDown = { status: 'reconnecting', ping: async () => 'PONG' };
const mlUp = /** @type {typeof fetch} */ (async () => new Response('{}', { status: 200 }));
const mlRefused = /** @type {typeof fetch} */ (
  async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  }
);
const ml500 = /** @type {typeof fetch} */ (async () => new Response('{}', { status: 500 }));

/** @param {Parameters<typeof createReadinessCheck>[0]} deps */
const appWith = (deps) =>
  createApp({ config: loadConfig(process.env), checkReady: createReadinessCheck(deps) });

/** A real MongoDB connection that has been closed: the database is unreachable for it. */
async function closedConnection() {
  const conn = mongoose.createConnection(String(process.env['MONGO_URI']));
  await conn.asPromise();
  await conn.close();
  return conn;
}

describe('liveness and readiness (F10)', () => {
  it('/healthz answers 200 even when every dependency is down', async () => {
    const conn = await closedConnection();
    const app = appWith({
      checkDb: () => checkDbReady(conn),
      redisClient: redisDown,
      mlServiceUrl: 'http://ml.local',
      fetchImpl: mlRefused,
    });
    const res = await request(app).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'ok' });
  });

  it('everything up: /ready is 200 "ready"', async () => {
    const app = appWith({ redisClient: redisUp, mlServiceUrl: 'http://ml.local', fetchImpl: mlUp });
    const res = await request(app).get('/ready');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      status: 'ready',
      checks: { db: 'up', redis: 'up', ml: 'up' },
    });
  });

  it.each([
    ['connection refused', mlRefused],
    ['HTTP 500', ml500],
  ])('ML down (%s): /ready is 200 "degraded" and names ML as down', async (_label, fetchImpl) => {
    const app = appWith({ redisClient: redisUp, mlServiceUrl: 'http://ml.local', fetchImpl });
    const res = await request(app).get('/ready');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      status: 'degraded',
      checks: { db: 'up', redis: 'up', ml: 'down' },
    });
  });

  it('MongoDB down (real closed connection): /ready is 503', async () => {
    const conn = await closedConnection();
    const app = appWith({
      checkDb: () => checkDbReady(conn),
      redisClient: redisUp,
      mlServiceUrl: 'http://ml.local',
      fetchImpl: mlUp,
    });
    const res = await request(app).get('/ready');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('Redis down: /ready is 503', async () => {
    const app = appWith({
      redisClient: redisDown,
      mlServiceUrl: 'http://ml.local',
      fetchImpl: mlUp,
    });
    const res = await request(app).get('/ready');
    expect(res.status).toBe(503);
  });

  it('/health is kept as an alias of /healthz for existing probes', async () => {
    const app = appWith({ redisClient: redisUp, mlServiceUrl: 'http://ml.local', fetchImpl: mlUp });
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'ok' });
  });
});

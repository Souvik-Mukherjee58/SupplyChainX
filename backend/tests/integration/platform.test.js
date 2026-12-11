import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';

describe('Platform (1.2)', () => {
  it('fails fast when required environment variables are missing', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow();
  });

  it('returns envelope on GET /health with X-Request-Id and security headers', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config });

    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.body).toEqual({
      success: true,
      data: { status: 'ok' },
      error: null,
      meta: { requestId: res.headers['x-request-id'] },
    });
  });

  it('preserves incoming X-Request-Id header', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config });

    const res = await request(app).get('/health').set('X-Request-Id', 'req-custom-123');
    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBe('req-custom-123');
    expect(res.body.meta.requestId).toBe('req-custom-123');
  });

  it('returns ready on GET /ready when DB is connected and 503 when disconnected', async () => {
    const config = loadConfig(process.env);
    const appReady = createApp({ config, checkReady: async () => ({ db: 'up' }) });
    const resOk = await request(appReady).get('/ready');
    expect(resOk.status).toBe(200);
    expect(resOk.body.success).toBe(true);
    expect(resOk.body.data.status).toBe('ready');

    const appDown = createApp({
      config,
      checkReady: async () => {
        throw new Error('DB down');
      },
    });
    const resDown = await request(appDown).get('/ready');
    expect(resDown.status).toBe(503);
    expect(resDown.body.success).toBe(false);
    expect(resDown.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('returns 404 envelope for unknown routes', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config });

    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.data).toBeNull();
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.meta.requestId).toBeTruthy();
  });
});

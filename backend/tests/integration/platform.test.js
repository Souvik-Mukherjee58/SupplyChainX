import { describe, it, expect } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';

describe('Platform & Auth Guard (1.2)', () => {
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

  it('returns ready on GET /ready when DB is connected', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config, checkReady: async () => ({ db: 'up' }) });
    const res = await request(app).get('/ready');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ready');
  });

  it('returns 503 on GET /ready when DB is disconnected', async () => {
    const config = loadConfig(process.env);
    const app = createApp({
      config,
      checkReady: async () => {
        throw new Error('DB down');
      },
    });
    const res = await request(app).get('/ready');
    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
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

  it('returns 400 INVALID_JSON on malformed JSON payload', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config });

    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('returns 401 when Authorization header is missing', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config });

    const res = await request(app).get('/api/v1/warehouses');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 401 when Bearer token is malformed', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config });

    const res = await request(app)
      .get('/api/v1/warehouses')
      .set('Authorization', 'Bearer not-a-valid-jwt');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 401 when Bearer JWT is expired', async () => {
    const config = loadConfig(process.env);
    const app = createApp({ config });
    const expiredToken = jwt.sign(
      { sub: '507f1f77bcf86cd799439011', orgId: '507f1f77bcf86cd799439012', role: 'owner' },
      config.JWT_ACCESS_SECRET,
      { expiresIn: -10 }
    );

    const res = await request(app)
      .get('/api/v1/warehouses')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });
});

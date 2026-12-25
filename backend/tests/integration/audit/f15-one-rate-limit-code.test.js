// Purpose: J5 / audit-1 F15. Every 429 carries one error code, RATE_LIMITED, whether the API limiter or an auth limiter refused the request, so a client handles rate limiting in one place.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';

describe('one code for every 429 (F15)', () => {
  it('the API limiter and the login limiter both answer RATE_LIMITED', async () => {
    const app = createApp({
      config: loadConfig(process.env),
      apiRateLimitPerIp: 50,
      apiRateLimitPerUser: 1,
      apiRateLimitWindowSeconds: 60,
    });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'F15',
        name: 'Owner',
        email: `f15-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    await request(app).get('/api/v1/warehouses').set(auth);
    const api = await request(app).get('/api/v1/warehouses').set(auth);
    expect(api.status).toBe(429);

    /** @type {import('supertest').Response | null} */
    let login = null;
    for (let i = 0; i < 30 && login?.status !== 429; i += 1) {
      login = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@test.dev', password: 'WrongPassword1!' });
    }
    expect(login?.status).toBe(429);
    expect([api.body.error.code, login?.body.error.code]).toEqual(['RATE_LIMITED', 'RATE_LIMITED']);
  });
});

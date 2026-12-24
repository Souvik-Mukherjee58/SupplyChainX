// Purpose: H5 / audit A14. An authenticated request is charged once against the per-IP limit (it used to be charged before and again after authentication), and sign-up has its own per-IP limiter.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';

/** @param {import('express').Express} app */
const register = (app) =>
  request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: 'Limit Org',
      name: 'Owner',
      email: `rl-${crypto.randomUUID()}@test.dev`,
      password: 'StrongPassword123!',
    });

describe('rate limits (A14)', () => {
  it('an authenticated request uses one point of the per-IP budget, not two', async () => {
    const PER_IP = 8;
    const app = createApp({
      config: loadConfig(process.env),
      apiRateLimitPerIp: PER_IP,
      apiRateLimitPerUser: 1000,
      authRateLimitMax: 1000,
    });
    const reg = await register(app); // one point
    expect(reg.status).toBe(201);
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    let served = 0;
    for (let i = 0; i < PER_IP + 2; i += 1) {
      const res = await request(app).get('/api/v1/warehouses').set(auth);
      if (res.status === 429) break;
      expect(res.status).toBe(200);
      served += 1;
    }
    expect(served).toBe(PER_IP - 1);
  });

  it('the per-user limit still applies to authenticated requests', async () => {
    const app = createApp({
      config: loadConfig(process.env),
      apiRateLimitPerIp: 1000,
      apiRateLimitPerUser: 3,
      authRateLimitMax: 1000,
    });
    const reg = await register(app);
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const statuses = [];
    for (let i = 0; i < 4; i += 1) {
      statuses.push((await request(app).get('/api/v1/warehouses').set(auth)).status);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it('sign-up has its own per-IP limiter', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 3 });
    const statuses = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await register(app)).status);
    expect(statuses).toEqual([201, 201, 201, 429]);
    const blocked = await register(app);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.body.error.message).toMatch(/sign-up/i);
  });

  it('the sign-up limit can be set apart from the login limit (R15)', async () => {
    const app = createApp({
      config: loadConfig(process.env),
      authRateLimitMax: 1,
      registerRateLimitMax: 3,
    });
    const statuses = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await register(app)).status);
    expect(statuses).toEqual([201, 201, 201, 429]);
  });
});

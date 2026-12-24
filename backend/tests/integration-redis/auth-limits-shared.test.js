// Purpose: J3 / review R15. The sign-up and login limits are kept in Redis when it is available, so they hold across API instances instead of each instance allowing the full limit.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { createRedisClient } from '../../src/config/redis.js';

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';

describe('auth limits across instances (R15)', () => {
  it('two API instances share one sign-up budget per IP', async () => {
    const redisClient = await createRedisClient(REDIS_URL);
    try {
      const keys = await redisClient.keys('auth_*');
      if (keys.length > 0) await redisClient.del(...keys);
      const config = loadConfig({ ...process.env, REDIS_URL });
      const a = createApp({ config, redisClient, authRateLimitMax: 2 });
      const b = createApp({ config, redisClient, authRateLimitMax: 2 });
      const signUp = (/** @type {import('express').Express} */ app) =>
        request(app)
          .post('/api/v1/auth/register')
          .send({
            orgName: 'Shared',
            name: 'Owner',
            email: `shared-${crypto.randomUUID()}@test.dev`,
            password: 'StrongPassword123!',
          });
      expect((await signUp(a)).status).toBe(201);
      expect((await signUp(b)).status).toBe(201);
      const third = await signUp(a);
      expect(third.status).toBe(429);
      expect(third.body.error.code).toBe('RATE_LIMITED');
      expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
    } finally {
      const keys = await redisClient.keys('auth_*');
      if (keys.length > 0) await redisClient.del(...keys);
      await redisClient.quit();
    }
  });
});

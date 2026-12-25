// Purpose: J5 / audit-1 F29. A password reset request takes the same time whether or not the email has an account: the known address's work (token write, a slow delivery) does not show in the response time.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';

describe('password reset request timing (F29)', () => {
  it('a known and an unknown address answer within the same time window', async () => {
    const app = createApp({
      config: loadConfig(process.env),
      authRateLimitMax: 1000,
      passwordResetDelivery: {
        // A slow mail provider.
        deliver: () => new Promise((resolve) => setTimeout(resolve, 800)),
      },
    });
    const email = `f29-${crypto.randomUUID()}@test.dev`;
    await request(app)
      .post('/api/v1/auth/register')
      .send({ orgName: 'F29', name: 'Owner', email, password: 'StrongPassword123!' });
    const timed = async (/** @type {string} */ address) => {
      const started = performance.now();
      const res = await request(app)
        .post('/api/v1/auth/password-reset/request')
        .send({ email: address });
      expect(res.status).toBe(202);
      return performance.now() - started;
    };
    await timed(email); // warm-up: first-request costs are not part of the comparison
    const known = [await timed(email), await timed(email)];
    const unknown = [
      await timed(`nobody-${crypto.randomUUID()}@test.dev`),
      await timed(`nobody-${crypto.randomUUID()}@test.dev`),
    ];
    const gap = Math.abs(Math.max(...known) - Math.max(...unknown));
    expect(Math.max(...known)).toBeLessThan(700);
    expect(gap).toBeLessThan(150);
  });
});

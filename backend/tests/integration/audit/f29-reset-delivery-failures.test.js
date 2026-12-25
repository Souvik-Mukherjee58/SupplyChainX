// Purpose: J5 / audit-1 F29 follow-up. With delivery no longer awaited, a failing mail provider (a rejected promise or a synchronous throw) is still logged, never surfaced to the caller, and the answer stays 202.
import crypto from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';

describe('password reset delivery failures (F29)', () => {
  it.each([
    ['rejects', () => Promise.reject(new Error('smtp down'))],
    [
      'throws',
      () => {
        throw new Error('smtp down');
      },
    ],
  ])('a delivery that %s is logged and the request still answers 202', async (_kind, deliver) => {
    /** @type {string[]} */
    const lines = [];
    const logger = pino({ level: 'warn' }, { write: (line) => lines.push(String(line)) });
    const app = createApp({
      config: loadConfig(process.env),
      authRateLimitMax: 1000,
      logger: /** @type {any} */ (logger),
      passwordResetDelivery: { deliver: /** @type {any} */ (deliver) },
    });
    const email = `f29f-${crypto.randomUUID()}@test.dev`;
    await request(app)
      .post('/api/v1/auth/register')
      .send({ orgName: 'F29F', name: 'Owner', email, password: 'StrongPassword123!' });
    const res = await request(app).post('/api/v1/auth/password-reset/request').send({ email });
    expect(res.status).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(lines.some((l) => l.includes('Password reset delivery failed'))).toBe(true);
  });
});

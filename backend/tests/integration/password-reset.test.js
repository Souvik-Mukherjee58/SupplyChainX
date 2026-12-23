// Purpose: F16 (partial). Password reset behind a pluggable delivery port: the same answer for known and unknown addresses, a single-use token that expires, all sessions revoked on reset, and the token never written to any log line.
import crypto from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { PasswordResetToken, RefreshToken } from '../../src/modules/auth/model.js';

const PASSWORD = 'StrongPassword123!';
const NEW_PASSWORD = 'EvenStrongerPassword456!';

/** @type {import('express').Express} */
let app;
/** @type {string[]} every log line the app wrote */
let logLines;
/** @type {Array<{ email: string, resetUrl: string, expiresAt: Date }>} */
let delivered;
/** @type {{ email: string, cookie: string }} */
let user;

const tokenOf = (/** @type {string} */ url) => decodeURIComponent(url.split('#token=')[1] ?? '');

beforeEach(async () => {
  logLines = [];
  delivered = [];
  const logger = pino({ level: 'trace' }, { write: (line) => logLines.push(String(line)) });
  app = createApp({
    config: loadConfig(process.env),
    authRateLimitMax: 1000,
    logger: /** @type {any} */ (logger),
    passwordResetDelivery: {
      deliver: async (/** @type {any} */ message) => {
        delivered.push(message);
      },
    },
  });
  const email = `reset-${crypto.randomUUID()}@test.dev`;
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({ orgName: `Reset ${crypto.randomUUID()}`, name: 'Owner', email, password: PASSWORD });
  user = { email, cookie: String(reg.headers['set-cookie']?.[0] ?? '').split(';')[0] };
});

const requestReset = (/** @type {string} */ email) =>
  request(app).post('/api/v1/auth/password-reset/request').send({ email });
const confirm = (/** @type {string} */ token, password = NEW_PASSWORD) =>
  request(app).post('/api/v1/auth/password-reset/confirm').send({ token, password });

describe('password reset (F16)', () => {
  it('answers the same for a known and an unknown address; only the known one gets a link', async () => {
    const known = await requestReset(user.email);
    const unknown = await requestReset(`nobody-${crypto.randomUUID()}@test.dev`);
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(unknown.body.data).toEqual(known.body.data); // meta carries a per-request id
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.email).toBe(user.email);
    expect(delivered[0]?.resetUrl).toMatch(/\/reset-password#token=/);
  });

  it('a reset sets the new password, ends every session, and the token works once', async () => {
    await requestReset(user.email);
    const token = tokenOf(delivered[0]?.resetUrl ?? '');
    const res = await confirm(token);
    expect(res.status).toBe(200);

    const oldLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: PASSWORD });
    expect(oldLogin.status).toBe(401);
    const newLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: NEW_PASSWORD });
    expect(newLogin.status).toBe(200);
    const oldSession = await request(app).post('/api/v1/auth/refresh').set('Cookie', user.cookie);
    expect(oldSession.status).toBe(401);

    const again = await confirm(token, 'YetAnotherPassword789!');
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('INVALID_RESET_TOKEN');
  });

  it('two concurrent confirmations of one token: exactly one succeeds', async () => {
    await requestReset(user.email);
    const token = tokenOf(delivered[0]?.resetUrl ?? '');
    const results = await Promise.all([confirm(token), confirm(token, 'OtherStrongPassword1!')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it('an expired token, a made-up token, and a superseded token are refused', async () => {
    await requestReset(user.email);
    await requestReset(user.email);
    const first = tokenOf(delivered[0]?.resetUrl ?? '');
    const second = tokenOf(delivered[1]?.resetUrl ?? '');
    expect((await confirm(first)).status).toBe(400); // superseded by the newer request
    expect((await confirm('x'.repeat(43))).status).toBe(400);
    await PasswordResetToken.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await confirm(second)).status).toBe(400);
  });

  it('the token never appears in any log line, and is stored only as a hash', async () => {
    await requestReset(user.email);
    const token = tokenOf(delivered[0]?.resetUrl ?? '');
    await confirm(token);
    expect(token.length).toBeGreaterThan(30);
    expect(logLines.length).toBeGreaterThan(0);
    expect(logLines.filter((line) => line.includes(token))).toEqual([]);
    const stored = await PasswordResetToken.find({}).lean();
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(await RefreshToken.countDocuments({ revokedAt: null, userId: stored[0]?.userId })).toBe(
      0
    );
  });
});

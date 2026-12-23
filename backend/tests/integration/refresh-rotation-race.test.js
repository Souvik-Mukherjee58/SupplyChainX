// Purpose: F6. Concurrent refreshes of one refresh token must not fork the session: exactly one child token is issued, and every other attempt is treated as reuse under the existing reuse-detection policy.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { RefreshToken } from '../../src/modules/auth/model.js';

const N = 10;

/** @param {import('express').Express} app */
async function loginCookie(app) {
  const email = `race-${crypto.randomUUID()}@test.dev`;
  await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Race ${crypto.randomUUID()}`,
      name: 'Owner',
      email,
      password: 'StrongPassword123!',
    });
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: 'StrongPassword123!' });
  const cookie = String(login.headers['set-cookie']?.[0] ?? '').split(';')[0];
  expect(cookie).toMatch(/^refreshToken=/);
  return cookie;
}

const tokenHash = (/** @type {string} */ cookie) =>
  crypto.createHash('sha256').update(cookie.replace('refreshToken=', '')).digest('hex');

describe('refresh-token rotation under concurrency (F6)', () => {
  it(`${N} concurrent refreshes of one token issue exactly one child; the rest are reuse`, async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const cookie = await loginCookie(app);
    const parent = await RefreshToken.findOne({ tokenHash: tokenHash(cookie) }).lean();
    expect(parent).toBeTruthy();

    const results = await Promise.all(
      Array.from({ length: N }, () =>
        request(app).post('/api/v1/auth/refresh').set('Cookie', cookie)
      )
    );

    const ok = results.filter((r) => r.status === 200);
    const reuse = results.filter(
      (r) => r.status === 401 && r.body.error.code === 'TOKEN_REUSE_DETECTED'
    );
    expect(ok).toHaveLength(1);
    expect(reuse).toHaveLength(N - 1);

    // Exactly one child was created from the parent: the session did not fork.
    const family = await RefreshToken.find({ familyId: parent?.familyId }).lean();
    expect(family).toHaveLength(2);
    // The parent records the one child it was replaced by.
    const child = family.find((t) => String(t._id) !== String(parent?._id));
    const storedParent = family.find((t) => String(t._id) === String(parent?._id));
    expect(storedParent?.replacedByTokenHash).toBe(child?.tokenHash);
  });

  it('a single refresh still rotates normally and the child keeps working', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const cookie = await loginCookie(app);
    const first = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
    expect(first.status).toBe(200);
    const childCookie = String(first.headers['set-cookie']?.[0] ?? '').split(';')[0];
    const second = await request(app).post('/api/v1/auth/refresh').set('Cookie', childCookie);
    expect(second.status).toBe(200);
    // The old parent presented again is reuse, which revokes the family (existing policy).
    const replay = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('TOKEN_REUSE_DETECTED');
  });
});

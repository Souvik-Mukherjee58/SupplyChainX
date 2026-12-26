// Purpose: A2. A refresh whose reply was lost can be retried with the old token for a short window while its successor is unused; every other reuse still revokes the family, and concurrent retries never leave more than one live token.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { RefreshToken } from '../../src/modules/auth/model.js';

const PASSWORD = 'StrongPassword123!';

/** @param {Record<string, string>} [env] */
const buildApp = (env = {}) =>
  createApp({ config: loadConfig({ ...process.env, ...env }), authRateLimitMax: 1000 });

/** @param {import('supertest').Response} res */
const cookieOf = (res) => String(res.headers['set-cookie']?.[0] ?? '').split(';')[0] ?? '';
const hashOf = (/** @type {string} */ cookie) =>
  crypto.createHash('sha256').update(cookie.replace('refreshToken=', '')).digest('hex');

/** @param {import('express').Express} app */
async function signIn(app) {
  const email = `grace-${crypto.randomUUID()}@test.dev`;
  await request(app)
    .post('/api/v1/auth/register')
    .send({ orgName: `Grace ${crypto.randomUUID()}`, name: 'Owner', email, password: PASSWORD });
  const login = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  const cookie = cookieOf(login);
  const doc = await RefreshToken.findOne({ tokenHash: hashOf(cookie) }).lean();
  return { cookie, familyId: String(doc?.familyId) };
}

/** @param {import('express').Express} app @param {string} cookie */
const refresh = (app, cookie) => request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
/** @param {string} familyId */
const liveInFamily = (familyId) => RefreshToken.find({ familyId, revokedAt: null }).lean();
/** Move the rotation of `cookie` into the past, as if the retry came that much later. */
const rotatedAgo = (/** @type {string} */ cookie, /** @type {number} */ ms) =>
  RefreshToken.updateOne(
    { tokenHash: hashOf(cookie) },
    { $set: { revokedAt: new Date(Date.now() - ms) } }
  );

describe('a lost refresh reply does not sign the user out (A2)', () => {
  it('a retry with the old token inside the window gets a fresh pair in the same family', async () => {
    const app = buildApp();
    const { cookie: oldCookie, familyId } = await signIn(app);
    const lost = await refresh(app, oldCookie); // the reply never reaches the client
    expect(lost.status).toBe(200);

    const retry = await refresh(app, oldCookie);
    expect(retry.status).toBe(200);
    expect(retry.body.data.accessToken).toBeTruthy();
    const fresh = cookieOf(retry);
    expect([oldCookie, cookieOf(lost)]).not.toContain(fresh);

    // The unused successor from the lost reply is revoked; the fresh token is the only live one.
    const live = await liveInFamily(familyId);
    expect(live.map((t) => t.tokenHash)).toEqual([hashOf(fresh)]);
    const me = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${retry.body.data.accessToken}`);
    expect(me.status).toBe(200);
    // And the session keeps rotating normally from the fresh token.
    const next = await refresh(app, fresh);
    expect(next.status).toBe(200);
  });

  it('a second lost reply can be retried too, while the window from the first rotation lasts', async () => {
    const app = buildApp();
    const { cookie: oldCookie, familyId } = await signIn(app);
    expect((await refresh(app, oldCookie)).status).toBe(200);
    expect((await refresh(app, oldCookie)).status).toBe(200);
    const third = await refresh(app, oldCookie);
    expect(third.status).toBe(200);
    expect((await liveInFamily(familyId)).map((t) => t.tokenHash)).toEqual([
      hashOf(cookieOf(third)),
    ]);
  });

  it('a retry after the window is reuse: the family is revoked', async () => {
    const app = buildApp();
    const { cookie: oldCookie, familyId } = await signIn(app);
    const lost = await refresh(app, oldCookie);
    expect(lost.status).toBe(200);
    await rotatedAgo(oldCookie, 21_000);

    const retry = await refresh(app, oldCookie);
    expect(retry.status).toBe(401);
    expect(retry.body.error.code).toBe('TOKEN_REUSE_DETECTED');
    expect(await liveInFamily(familyId)).toHaveLength(0);
    expect((await refresh(app, cookieOf(lost))).status).toBe(401);
  });

  it('the window is configurable: REFRESH_REUSE_GRACE_SECONDS=0 turns it off', async () => {
    const app = buildApp({ REFRESH_REUSE_GRACE_SECONDS: '0' });
    const { cookie: oldCookie, familyId } = await signIn(app);
    expect((await refresh(app, oldCookie)).status).toBe(200);
    const retry = await refresh(app, oldCookie);
    expect(retry.body.error.code).toBe('TOKEN_REUSE_DETECTED');
    expect(await liveInFamily(familyId)).toHaveLength(0);
  });

  it('reuse after the successor was used revokes the family, inside the window too', async () => {
    const app = buildApp();
    const { cookie: oldCookie, familyId } = await signIn(app);
    const first = await refresh(app, oldCookie);
    const second = await refresh(app, cookieOf(first)); // the successor is used
    expect(second.status).toBe(200);

    const replay = await refresh(app, oldCookie);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('TOKEN_REUSE_DETECTED');
    expect(await liveInFamily(familyId)).toHaveLength(0);
    expect((await refresh(app, cookieOf(second))).status).toBe(401);
  });

  it('a successor revoked by a retry is not itself retryable: presenting it is reuse', async () => {
    const app = buildApp();
    const { cookie: oldCookie, familyId } = await signIn(app);
    const lost = await refresh(app, oldCookie);
    const retry = await refresh(app, oldCookie);
    expect(retry.status).toBe(200);

    // Whoever holds the lost reply's token (it was never delivered to the user) trips detection.
    const intercepted = await refresh(app, cookieOf(lost));
    expect(intercepted.status).toBe(401);
    expect(intercepted.body.error.code).toBe('TOKEN_REUSE_DETECTED');
    expect(await liveInFamily(familyId)).toHaveLength(0);
  });

  it('two concurrent retries of the same old token leave exactly one live token', async () => {
    const app = buildApp();
    const { cookie: oldCookie, familyId } = await signIn(app);
    const lost = await refresh(app, oldCookie);
    expect(lost.status).toBe(200);

    const results = await Promise.all([refresh(app, oldCookie), refresh(app, oldCookie)]);
    for (const r of results) expect([200, 401]).toContain(r.status);
    const live = await liveInFamily(familyId);
    expect(live).toHaveLength(1);
    // The one live token is one that a retry handed out, not the lost reply's.
    const issued = results.filter((r) => r.status === 200).map((r) => hashOf(cookieOf(r)));
    expect(issued).toContain(live[0]?.tokenHash);
    expect(live[0]?.tokenHash).not.toBe(hashOf(cookieOf(lost)));
  });

  it('ten concurrent retries still leave at most one live token, which a retry handed out', async () => {
    const app = buildApp();
    const { cookie: oldCookie, familyId } = await signIn(app);
    const lost = await refresh(app, oldCookie);
    const results = await Promise.all(Array.from({ length: 10 }, () => refresh(app, oldCookie)));
    const live = await liveInFamily(familyId);
    expect(live.length).toBeLessThanOrEqual(1);
    const issued = results.filter((r) => r.status === 200).map((r) => hashOf(cookieOf(r)));
    for (const token of live) expect(issued).toContain(token.tokenHash);
    expect(live.map((t) => t.tokenHash)).not.toContain(hashOf(cookieOf(lost)));
  });

  it('with the window on, ten concurrent first uses of one live token still do not fork it', async () => {
    const app = buildApp();
    const { cookie, familyId } = await signIn(app);
    const results = await Promise.all(Array.from({ length: 10 }, () => refresh(app, cookie)));
    for (const r of results) expect([200, 401]).toContain(r.status);
    expect((await liveInFamily(familyId)).length).toBeLessThanOrEqual(1);
  });

  it('a stolen old token presented after the user has refreshed again still revokes the family', async () => {
    const app = buildApp();
    const { cookie: stolen, familyId } = await signIn(app);
    const userFirst = await refresh(app, stolen);
    const userSecond = await refresh(app, cookieOf(userFirst));
    const userThird = await refresh(app, cookieOf(userSecond));
    expect(userThird.status).toBe(200);

    const attacker = await refresh(app, stolen);
    expect(attacker.status).toBe(401);
    expect(attacker.body.error.code).toBe('TOKEN_REUSE_DETECTED');
    expect(await liveInFamily(familyId)).toHaveLength(0);
    expect((await refresh(app, cookieOf(userThird))).status).toBe(401);
  });

  it('a revoked family (logout) is never revived by a retry inside the window', async () => {
    const app = buildApp();
    const { cookie: oldCookie, familyId } = await signIn(app);
    const lost = await refresh(app, oldCookie);
    await request(app).post('/api/v1/auth/logout').set('Cookie', cookieOf(lost));

    const retry = await refresh(app, oldCookie);
    expect(retry.status).toBe(401);
    expect(await liveInFamily(familyId)).toHaveLength(0);
  });
});

describe('REFRESH_REUSE_GRACE_SECONDS (A2)', () => {
  const base = {
    MONGO_URI: 'mongodb://localhost:27017/x',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    ML_INTERNAL_TOKEN: 'ml-token-123',
  };
  it('defaults to 20 seconds', () => {
    expect(loadConfig(base).REFRESH_REUSE_GRACE_SECONDS).toBe(20);
  });
  it.each(['-1', '61', 'abc', '1.5'])('refuses %s (0 to 60 whole seconds)', (value) => {
    expect(() => loadConfig({ ...base, REFRESH_REUSE_GRACE_SECONDS: value })).toThrow(
      /REFRESH_REUSE_GRACE_SECONDS/
    );
  });
});

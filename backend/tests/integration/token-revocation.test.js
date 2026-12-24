// Purpose: G3. An access token stops working on the next request after the user is deactivated, resets their password, has their role changed, or logs out everywhere (per-user token version), including under concurrent requests; if the version cannot be checked, writes fail closed.
import crypto from 'node:crypto';
import http from 'node:http';
import { io as ioClient } from 'socket.io-client';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { User } from '../../src/modules/auth/model.js';
import { authRepository } from '../../src/modules/auth/repository.js';
import { attachSocketServer } from '../../src/realtime/socket.js';

const PASSWORD = 'StrongPassword123!';
/** @type {import('express').Express} */
let app;
/** @type {any[]} */
let delivered;
/** @type {{ owner: Record<string, string>, member: { id: string, email: string, token: string, cookie: string } }} */
let o;

const bearer = (/** @type {string} */ token) => ({ Authorization: `Bearer ${token}` });
const cookieOf = (/** @type {request.Response} */ res) =>
  String(res.headers['set-cookie']?.[0] ?? '').split(';')[0];
/** A read and a write the member is allowed to make while their token is valid. */
const read = (/** @type {string} */ token) =>
  request(app).get('/api/v1/notifications').set(bearer(token));

beforeEach(async () => {
  delivered = [];
  app = createApp({
    config: loadConfig(process.env),
    authRateLimitMax: 1000,
    passwordResetDelivery: { deliver: async (/** @type {any} */ m) => void delivered.push(m) },
  });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Revoke ${crypto.randomUUID()}`,
      name: 'Owner',
      email: `o-${crypto.randomUUID()}@test.dev`,
      password: PASSWORD,
    });
  const owner = bearer(reg.body.data.accessToken);
  const email = `pm-${crypto.randomUUID()}@test.dev`;
  const invite = await request(app)
    .post('/api/v1/rbac/invites')
    .set(owner)
    .send({ email, role: 'procurement_manager' });
  const accepted = await request(app)
    .post('/api/v1/auth/accept-invite')
    .send({ token: invite.body.data.inviteToken, name: 'PM', password: PASSWORD });
  o = {
    owner,
    member: {
      id: accepted.body.data.user.id,
      email,
      token: accepted.body.data.accessToken,
      cookie: cookieOf(accepted),
    },
  };
  expect((await read(o.member.token)).status).toBe(200);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const expectRevoked = (/** @type {request.Response} */ res) => {
  expect(res.status).toBe(401);
  expect(res.body.error.code).toBe('TOKEN_REVOKED');
};

describe('access tokens are revoked at once (G3)', () => {
  it('after deactivation, the existing access token is rejected on the next request', async () => {
    await request(app)
      .patch(`/api/v1/rbac/users/${o.member.id}/status`)
      .set(o.owner)
      .send({ isActive: false });
    expectRevoked(await read(o.member.token));
  });

  it('a role downgrade takes effect on the next request', async () => {
    const createReq = (/** @type {string} */ token) =>
      request(app).post('/api/v1/procurement/requisitions').set(bearer(token)).send({});
    // As procurement manager the request reaches validation (400), not authorization.
    expect((await createReq(o.member.token)).status).toBe(400);
    await request(app)
      .patch(`/api/v1/rbac/users/${o.member.id}/role`)
      .set(o.owner)
      .send({ role: 'analyst' });
    expectRevoked(await createReq(o.member.token));
    // The client refreshes on a 401 and gets a token with the new role, which is now refused.
    const refreshed = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', o.member.cookie);
    expect(refreshed.status).toBe(200);
    const asAnalyst = await createReq(refreshed.body.data.accessToken);
    expect(asAnalyst.status).toBe(403);
  });

  it('after a password reset, the existing access token is rejected', async () => {
    await request(app).post('/api/v1/auth/password-reset/request').send({ email: o.member.email });
    const token = decodeURIComponent(String(delivered[0]?.resetUrl).split('#token=')[1]);
    const reset = await request(app)
      .post('/api/v1/auth/password-reset/confirm')
      .send({ token, password: 'AnotherStrongPassword1!' });
    expect(reset.status).toBe(200);
    expectRevoked(await read(o.member.token));
  });

  it('log out everywhere ends the access token and every refresh token', async () => {
    const res = await request(app).post('/api/v1/auth/logout-all').set(bearer(o.member.token));
    expect(res.status).toBe(200);
    expectRevoked(await read(o.member.token));
    const refresh = await request(app).post('/api/v1/auth/refresh').set('Cookie', o.member.cookie);
    expect(refresh.status).toBe(401);
  });

  it('requests racing a deactivation either succeed or are refused, never fail; afterwards all are refused', async () => {
    const inFlight = Array.from({ length: 20 }, () => read(o.member.token));
    const deactivate = request(app)
      .patch(`/api/v1/rbac/users/${o.member.id}/status`)
      .set(o.owner)
      .send({ isActive: false });
    const [results, done] = await Promise.all([Promise.all(inFlight), deactivate]);
    expect(done.status).toBe(200);
    expect(results.every((r) => r.status === 200 || r.status === 401)).toBe(true);
    expectRevoked(await read(o.member.token));
  });

  it('concurrent changes each bump the version (atomic increments)', async () => {
    const before = (await User.findById(o.member.id).lean())?.tokenVersion ?? 0;
    await Promise.all([
      request(app)
        .patch(`/api/v1/rbac/users/${o.member.id}/role`)
        .set(o.owner)
        .send({ role: 'analyst' }),
      request(app)
        .patch(`/api/v1/rbac/users/${o.member.id}/role`)
        .set(o.owner)
        .send({ role: 'inventory_manager' }),
    ]);
    const after = (await User.findById(o.member.id).lean())?.tokenVersion ?? 0;
    expect(after).toBe(before + 2);
  });

  it('when the version cannot be checked, reads still work and writes fail closed', async () => {
    vi.spyOn(authRepository, 'findTokenState').mockRejectedValue(new Error('db down'));
    const { clearTokenStateCache } = await import('../../src/modules/auth/tokenVersionService.js');
    clearTokenStateCache();
    expect((await read(o.member.token)).status).toBe(200);
    const write = await request(app)
      .post('/api/v1/notifications/read-all')
      .set(bearer(o.member.token));
    expect(write.status).toBe(503);
  });

  it('a socket cannot connect with a revoked access token', async () => {
    const config = loadConfig(process.env);
    const server = http.createServer(app);
    const io = attachSocketServer(server, config);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
    try {
      await request(app)
        .patch(`/api/v1/rbac/users/${o.member.id}/status`)
        .set(o.owner)
        .send({ isActive: false });
      const outcome = await new Promise((resolve) => {
        const c = ioClient(`http://127.0.0.1:${port}`, {
          auth: { token: o.member.token },
          transports: ['websocket'],
          reconnection: false,
        });
        c.on('connect', () => {
          c.disconnect();
          resolve('connected');
        });
        c.on('connect_error', () => resolve('refused'));
      });
      expect(outcome).toBe('refused');
    } finally {
      await new Promise((resolve) => io.close(() => resolve(undefined)));
    }
  });
});

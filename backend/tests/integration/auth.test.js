import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { AuditLog } from '../../src/modules/audit/model.js';
import { RefreshToken, User } from '../../src/modules/auth/model.js';
import { Invite } from '../../src/modules/rbac/model.js';

function buildApp(overrides = {}) {
  const config = loadConfig(process.env);
  return createApp({ config, ...overrides });
}

async function registerSampleOrg(app, suffix = '1') {
  return request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Org ${suffix}`,
      name: `Owner ${suffix}`,
      email: `owner-${suffix}@acme.test`,
      password: 'StrongPassword123!',
    });
}

describe('Auth, Refresh Rotation & Invites (1.3)', () => {
  it('registers an organization with an owner, sets httpOnly refresh cookie, and writes audit log', async () => {
    const app = buildApp();
    const res = await registerSampleOrg(app, 'reg');

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.accessToken).toBeTruthy();
    expect(res.body.data.user.role).toBe('owner');
    expect(res.body.data.user.orgId).toBeTruthy();
    expect(res.body.data.user.passwordHash).toBeUndefined();

    const cookies = res.headers['set-cookie'];
    expect(cookies).toBeDefined();
    expect(cookies[0]).toContain('refreshToken=');
    expect(cookies[0]).toContain('HttpOnly');

    const logs = await AuditLog.find({ orgId: res.body.data.user.orgId });
    expect(logs.length).toBeGreaterThanOrEqual(1);
    expect(logs[0].action).toBe('org.register');
  });

  it('rejects duplicate email registration with 409 EMAIL_EXISTS', async () => {
    const app = buildApp();
    await registerSampleOrg(app, 'dup');
    const res = await registerSampleOrg(app, 'dup');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_EXISTS');
  });

  it('returns 400 VALIDATION_ERROR on invalid register body', async () => {
    const app = buildApp();
    const res = await request(app).post('/api/v1/auth/register').send({
      orgName: 'A',
      name: 'B',
      email: 'bad-email',
      password: '123',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('logs in with valid credentials and returns accessToken + refresh cookie', async () => {
    const app = buildApp();
    await registerSampleOrg(app, 'loginok');

    const res = await request(app).post('/api/v1/auth/login').send({
      email: 'owner-loginok@acme.test',
      password: 'StrongPassword123!',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTruthy();
    expect(res.headers['set-cookie'][0]).toContain('refreshToken=');
  });

  it('rejects login for wrong password with 401', async () => {
    const app = buildApp();
    await registerSampleOrg(app, 'badpw');

    const res = await request(app).post('/api/v1/auth/login').send({
      email: 'owner-badpw@acme.test',
      password: 'WrongPassword!',
    });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rejects login for inactive user with 401', async () => {
    const app = buildApp();
    await registerSampleOrg(app, 'inact');
    await User.updateOne({ email: 'owner-inact@acme.test' }, { $set: { isActive: false } });

    const res = await request(app).post('/api/v1/auth/login').send({
      email: 'owner-inact@acme.test',
      password: 'StrongPassword123!',
    });
    expect(res.status).toBe(401);
  });

  it('returns 400 VALIDATION_ERROR on invalid login body', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'not-email', password: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rotates refresh token cleanly and revokes entire family on reuse detection', async () => {
    // Presenting cookie1 again while cookie2 is unused is, inside the A2 grace window, the retry
    // of a lost reply (refresh-grace-retry.test.js). This test proves the strict policy, so it
    // runs with the window off; reuse inside the window is covered there.
    const app = createApp({
      config: loadConfig({ ...process.env, REFRESH_REUSE_GRACE_SECONDS: '0' }),
    });
    await registerSampleOrg(app, 'rot');

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'owner-rot@acme.test',
      password: 'StrongPassword123!',
    });
    const cookie1 = loginRes.headers['set-cookie'][0];

    const refresh1 = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie1);
    expect(refresh1.status).toBe(200);
    expect(refresh1.body.data.accessToken).toBeTruthy();
    const cookie2 = refresh1.headers['set-cookie'][0];
    expect(cookie2).not.toBe(cookie1);

    const reuseRes = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie1);
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.error.code).toBe('TOKEN_REUSE_DETECTED');

    const afterRevoke = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie2);
    expect(afterRevoke.status).toBe(401);

    const families = await RefreshToken.distinct('familyId', { revokedAt: null });
    expect(families.length).toBe(1);
    const activeInLoginFamily = await RefreshToken.countDocuments({
      familyId: { $ne: families[0] },
      revokedAt: null,
    });
    expect(activeInLoginFamily).toBe(0);
  });

  it('returns 401 when refresh cookie is missing', async () => {
    const app = buildApp();
    const res = await request(app).post('/api/v1/auth/refresh');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 401 when refresh token is unknown', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'refreshToken=nonexistent-token-value');
    expect(res.status).toBe(401);
  });

  it('returns 401 when refresh token is expired', async () => {
    const app = buildApp();
    const reg = await registerSampleOrg(app, 'rexp');
    const cookie = reg.headers['set-cookie'][0];

    await RefreshToken.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 60000) } });

    const res = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/expired/i);
  });

  it('logs out and invalidates refresh token family', async () => {
    const app = buildApp();
    const regRes = await registerSampleOrg(app, 'out');
    const cookie = regRes.headers['set-cookie'][0];

    const logoutRes = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
    expect(logoutRes.status).toBe(200);

    const refreshAfterLogout = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie);
    expect(refreshAfterLogout.status).toBe(401);
  });

  it('enforces login rate limiting (429 RATE_LIMITED)', async () => {
    const app = buildApp({ authRateLimitMax: 3 });

    for (let i = 0; i < 3; i += 1) {
      const res = await request(app).post('/api/v1/auth/login').send({
        email: 'nobody@test.local',
        password: 'WrongPassword123!',
      });
      expect(res.status).toBe(401);
    }

    const blocked = await request(app).post('/api/v1/auth/login').send({
      email: 'nobody@test.local',
      password: 'WrongPassword123!',
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });

  it('invites a user into caller org, allows accept, and returns /auth/me permissions', async () => {
    const app = buildApp();
    const regRes = await registerSampleOrg(app, 'inv');
    const ownerToken = regRes.body.data.accessToken;
    const orgId = regRes.body.data.user.orgId;

    const inviteRes = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'eve@acme.test', role: 'inventory_manager' });
    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.data.inviteToken).toBeTruthy();

    const acceptRes = await request(app).post('/api/v1/auth/accept-invite').send({
      token: inviteRes.body.data.inviteToken,
      name: 'Eve Inventory',
      password: 'StrongPassword123!',
    });
    expect(acceptRes.status).toBe(201);
    expect(acceptRes.body.data.user.orgId).toBe(orgId);
    expect(acceptRes.body.data.user.role).toBe('inventory_manager');

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${acceptRes.body.data.accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.email).toBe('eve@acme.test');
    expect(meRes.body.data.permissions.inventory).toContain('move');
  });

  it('rejects reusing an already-accepted invite token with 400 INVALID_INVITE', async () => {
    const app = buildApp();
    const regRes = await registerSampleOrg(app, 'invreuse');
    const ownerToken = regRes.body.data.accessToken;

    const inviteRes = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'reuse@acme.test', role: 'analyst' });
    const inviteToken = inviteRes.body.data.inviteToken;

    const firstAccept = await request(app).post('/api/v1/auth/accept-invite').send({
      token: inviteToken,
      name: 'First User',
      password: 'StrongPassword123!',
    });
    expect(firstAccept.status).toBe(201);

    const secondAccept = await request(app).post('/api/v1/auth/accept-invite').send({
      token: inviteToken,
      name: 'Second User',
      password: 'StrongPassword123!',
    });
    expect(secondAccept.status).toBe(400);
    expect(secondAccept.body.error.code).toBe('INVALID_INVITE');
  });

  it('rejects an expired invite token with 400 INVALID_INVITE', async () => {
    const app = buildApp();
    const regRes = await registerSampleOrg(app, 'invexp');
    const ownerToken = regRes.body.data.accessToken;

    const inviteRes = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'expired@acme.test', role: 'analyst' });

    await Invite.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 60000) } });

    const res = await request(app).post('/api/v1/auth/accept-invite').send({
      token: inviteRes.body.data.inviteToken,
      name: 'Late User',
      password: 'StrongPassword123!',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_INVITE');
  });

  it('rejects inviting an email that already has an account with 409', async () => {
    const app = buildApp();
    const regRes = await registerSampleOrg(app, 'invdup');
    const ownerToken = regRes.body.data.accessToken;

    const res = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'owner-invdup@acme.test', role: 'analyst' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_EXISTS');
  });
});

import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { AuditLog } from '../../src/modules/audit/model.js';
import { RefreshToken } from '../../src/modules/auth/model.js';

function buildApp(overrides = {}) {
  const config = loadConfig(process.env);
  return createApp({ config, ...overrides });
}

describe('Auth & Refresh Rotation (1.3)', () => {
  it('registers an organization with an owner, sets httpOnly refresh cookie, and writes audit log', async () => {
    const app = buildApp();
    const res = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Acme Logistics',
      name: 'Alice Owner',
      email: 'alice@acme.test',
      password: 'StrongPassword123!',
    });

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

  it('logs in, rotates refresh token, and revokes entire family on reuse detection', async () => {
    const app = buildApp();
    await request(app).post('/api/v1/auth/register').send({
      orgName: 'Beta Supply',
      name: 'Bob Owner',
      email: 'bob@beta.test',
      password: 'StrongPassword123!',
    });

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: 'bob@beta.test',
      password: 'StrongPassword123!',
    });

    expect(loginRes.status).toBe(200);
    const cookie1 = loginRes.headers['set-cookie'][0];

    // Rotate 1 -> gets cookie2
    const refresh1 = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie1);
    expect(refresh1.status).toBe(200);
    expect(refresh1.body.data.accessToken).toBeTruthy();
    const cookie2 = refresh1.headers['set-cookie'][0];
    expect(cookie2).not.toBe(cookie1);

    // Reuse cookie1 (stolen old token) -> must trigger reuse detection and revoke family!
    const reuseRes = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie1);
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.error.code).toBe('TOKEN_REUSE_DETECTED');

    // Now even cookie2 must be rejected because entire family was revoked
    const afterRevoke = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie2);
    expect(afterRevoke.status).toBe(401);

    // Register created family 1 (1 active token); login created family 2 which is now completely revoked
    const families = await RefreshToken.distinct('familyId', { revokedAt: null });
    expect(families.length).toBe(1);
    const activeInLoginFamily = await RefreshToken.countDocuments({
      familyId: { $ne: families[0] },
      revokedAt: null,
    });
    expect(activeInLoginFamily).toBe(0);
  });

  it('logs out and invalidates refresh token', async () => {
    const app = buildApp();
    const regRes = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Gamma Corp',
      name: 'Cara Owner',
      email: 'cara@gamma.test',
      password: 'StrongPassword123!',
    });
    const cookie = regRes.headers['set-cookie'][0];

    const logoutRes = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
    expect(logoutRes.status).toBe(200);

    const refreshAfterLogout = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie);
    expect(refreshAfterLogout.status).toBe(401);
  });

  it('enforces login rate limiting', async () => {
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

  it('invites a user into the caller org and lets them accept invite', async () => {
    const app = buildApp();
    const regRes = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Delta Chain',
      name: 'Dan Owner',
      email: 'dan@delta.test',
      password: 'StrongPassword123!',
    });
    const ownerToken = regRes.body.data.accessToken;
    const orgId = regRes.body.data.user.orgId;

    const inviteRes = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        email: 'eve@delta.test',
        role: 'inventory_manager',
      });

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
    expect(meRes.body.data.user.email).toBe('eve@delta.test');
    expect(meRes.body.data.permissions.inventory).toContain('move');
  });
});

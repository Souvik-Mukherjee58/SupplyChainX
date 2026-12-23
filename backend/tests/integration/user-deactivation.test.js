// Purpose: F16 (partial). An owner can deactivate a user; every refresh token the user holds is revoked at once, so no session outlives the deactivation beyond the access token's 15-minute life. Login stays refused until the user is reactivated; old sessions stay revoked.
import crypto from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { RefreshToken } from '../../src/modules/auth/model.js';

const PASSWORD = 'StrongPassword123!';
/** @type {import('express').Express} */
let app;
/** @type {Record<string, string>} */
let owner;
/** @type {{ id: string, email: string, auth: Record<string, string>, cookies: string[] }} */
let member;

const cookieOf = (/** @type {request.Response} */ res) =>
  String(res.headers['set-cookie']?.[0] ?? '').split(';')[0];

beforeEach(async () => {
  app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Deact ${crypto.randomUUID()}`,
      name: 'Owner',
      email: `o-${crypto.randomUUID()}@test.dev`,
      password: PASSWORD,
    });
  owner = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const email = `pm-${crypto.randomUUID()}@test.dev`;
  const invite = await request(app)
    .post('/api/v1/rbac/invites')
    .set(owner)
    .send({ email, role: 'procurement_manager' });
  const accepted = await request(app)
    .post('/api/v1/auth/accept-invite')
    .send({ token: invite.body.data.inviteToken, name: 'PM', password: PASSWORD });
  // Two sessions: the accepted invite and a second login (another device).
  const login = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  member = {
    id: accepted.body.data.user.id,
    email,
    auth: { Authorization: `Bearer ${accepted.body.data.accessToken}` },
    cookies: [cookieOf(accepted), cookieOf(login)],
  };
});

const setStatus = (
  /** @type {Record<string, string>} */ who,
  /** @type {string} */ id,
  isActive = false
) => request(app).patch(`/api/v1/rbac/users/${id}/status`).set(who).send({ isActive });

describe('user deactivation (F16)', () => {
  it('revokes every refresh token of the user at once, and refreshing fails', async () => {
    expect(member.cookies.every((c) => c.startsWith('refreshToken='))).toBe(true);
    const res = await setStatus(owner, member.id);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: member.id, isActive: false });

    expect(await RefreshToken.countDocuments({ userId: member.id, revokedAt: null })).toBe(0);
    for (const cookie of member.cookies) {
      const refresh = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
      expect(refresh.status).toBe(401);
    }
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: member.email, password: PASSWORD });
    expect(login.status).toBe(401);
  });

  it('reactivation allows a new login; the old sessions stay revoked', async () => {
    await setStatus(owner, member.id);
    const res = await setStatus(owner, member.id, true);
    expect(res.status).toBe(200);
    expect(res.body.data.isActive).toBe(true);
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: member.email, password: PASSWORD });
    expect(login.status).toBe(200);
    const old = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', member.cookies[1] ?? '');
    expect(old.status).toBe(401);
  });

  it('only a user allowed to manage roles may do it, and nobody can deactivate themselves', async () => {
    const byMember = await setStatus(member.auth, member.id);
    expect(byMember.status).toBe(403);
    const me = await request(app).get('/api/v1/auth/me').set(owner);
    const self = await setStatus(owner, me.body.data.id ?? me.body.data.user?.id);
    expect(self.status).toBe(400);
    expect(self.body.error.code).toBe('SELF_STATUS_CHANGE');
  });

  it('is audited', async () => {
    await setStatus(owner, member.id);
    const audit = await request(app).get('/api/v1/audit?limit=50').set(owner);
    const actions = (audit.body.data ?? []).map((/** @type {any} */ a) => a.action);
    expect(actions).toContain('user.deactivate');
  });
});

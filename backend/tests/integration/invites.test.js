// Purpose: Invitations: an inviter can only grant roles below their own (owners may grant any), production returns a copyable single-use link, and raw tokens are never logged or stored.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';

const PASSWORD = 'StrongPassword123!';

afterEach(() => {
  vi.restoreAllMocks();
});

/** @param {Record<string, string>} [env] @param {Record<string, unknown>} [deps] */
function appFor(env = {}, deps = {}) {
  const config = loadConfig({
    ...process.env,
    CORS_ORIGIN: 'https://app.example.test',
    ...env,
  });
  return createApp({ config, authRateLimitMax: 1000, ...deps });
}

/** @param {import('express').Express} app */
async function registerOwner(app) {
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Invite Org ${crypto.randomUUID()}`,
      name: 'Owner',
      email: `owner-${crypto.randomUUID()}@test.dev`,
      password: PASSWORD,
    });
  expect(reg.status).toBe(201);
  return { Authorization: `Bearer ${reg.body.data.accessToken}` };
}

/**
 * @param {import('express').Express} app
 * @param {Record<string, string>} inviterAuth
 * @param {string} role
 */
async function inviteAndAccept(app, inviterAuth, role) {
  const invite = await request(app)
    .post('/api/v1/rbac/invites')
    .set(inviterAuth)
    .send({ email: `${role}-${crypto.randomUUID()}@test.dev`, role });
  expect(invite.status).toBe(201);
  const accepted = await request(app)
    .post('/api/v1/auth/accept-invite')
    .send({ token: invite.body.data.inviteToken, name: role, password: PASSWORD });
  expect(accepted.status).toBe(201);
  return { Authorization: `Bearer ${accepted.body.data.accessToken}` };
}

describe('role ceiling on invitations', () => {
  it.each(['owner', 'supply_chain_manager'])(
    'a supply chain manager cannot invite a %s (403 ROLE_NOT_GRANTABLE, nothing stored)',
    async (role) => {
      const app = appFor();
      const owner = await registerOwner(app);
      const manager = await inviteAndAccept(app, owner, 'supply_chain_manager');
      const res = await request(app)
        .post('/api/v1/rbac/invites')
        .set(manager)
        .send({ email: `escalate-${crypto.randomUUID()}@test.dev`, role });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ROLE_NOT_GRANTABLE');
      const pending = await request(app).get('/api/v1/rbac/invites').set(owner);
      expect(pending.body.data).toEqual([]);
    }
  );

  it.each(['procurement_manager', 'inventory_manager', 'warehouse_manager', 'analyst'])(
    'a supply chain manager can invite a %s',
    async (role) => {
      const app = appFor();
      const owner = await registerOwner(app);
      const manager = await inviteAndAccept(app, owner, 'supply_chain_manager');
      const res = await request(app)
        .post('/api/v1/rbac/invites')
        .set(manager)
        .send({ email: `ok-${crypto.randomUUID()}@test.dev`, role });
      expect(res.status).toBe(201);
    }
  );

  it('an owner can invite another owner', async () => {
    const app = appFor();
    const owner = await registerOwner(app);
    const res = await request(app)
      .post('/api/v1/rbac/invites')
      .set(owner)
      .send({ email: `co-owner-${crypto.randomUUID()}@test.dev`, role: 'owner' });
    expect(res.status).toBe(201);
  });
});

describe('invitation delivery in production', () => {
  it('returns a copyable link whose token is single-use, and the full flow works', async () => {
    const app = appFor({ NODE_ENV: 'production', METRICS_TOKEN: 'prod-metrics-token-0123456789' });
    const owner = await registerOwner(app);
    const email = `prod-${crypto.randomUUID()}@test.dev`;
    const invite = await request(app)
      .post('/api/v1/rbac/invites')
      .set(owner)
      .send({ email, role: 'analyst' });
    expect(invite.status).toBe(201);

    const { inviteUrl, inviteToken } = invite.body.data;
    // The token travels in the URL fragment, which browsers never send to servers or in Referer.
    expect(inviteUrl).toBe(`https://app.example.test/accept-invite#token=${inviteToken}`);
    expect(inviteToken).toMatch(/^[0-9a-f]{64}$/); // 256 random bits

    const token = new URL(inviteUrl).hash.replace('#token=', '');
    const accepted = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token, name: 'Prod Analyst', password: PASSWORD });
    expect(accepted.status).toBe(201);
    expect(accepted.body.data.user).toMatchObject({ email, role: 'analyst' });

    const again = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token, name: 'Second Try', password: PASSWORD });
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('INVALID_INVITE');
  });

  it('an expired invitation is refused', async () => {
    const app = appFor();
    const owner = await registerOwner(app);
    const invite = await request(app)
      .post('/api/v1/rbac/invites')
      .set(owner)
      .send({ email: `late-${crypto.randomUUID()}@test.dev`, role: 'analyst' });
    await mongoose.connection
      .collection('invites')
      .updateOne(
        { email: invite.body.data.invite.email },
        { $set: { expiresAt: new Date(Date.now() - 1000) } }
      );
    const res = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: invite.body.data.inviteToken, name: 'Late', password: PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_INVITE');
  });

  it('five concurrent acceptances of one token create exactly one user', async () => {
    const app = appFor();
    const owner = await registerOwner(app);
    const email = `race-${crypto.randomUUID()}@test.dev`;
    const invite = await request(app)
      .post('/api/v1/rbac/invites')
      .set(owner)
      .send({ email, role: 'analyst' });
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        request(app)
          .post('/api/v1/auth/accept-invite')
          .send({ token: invite.body.data.inviteToken, name: `Racer ${i}`, password: PASSWORD })
      )
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.every((r) => r.status === 201 || r.status === 400 || r.status === 409)).toBe(
      true
    );
    expect(await mongoose.connection.collection('users').countDocuments({ email })).toBe(1);
  });
});

describe('invitation secrecy and delivery port', () => {
  it('hands the link to the delivery port, stores only a hash, and never logs the raw token', async () => {
    const delivered = [];
    const inviteDelivery = {
      deliver: vi.fn(async (/** @type {any} */ message) => delivered.push(message)),
    };
    const writes = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      writes.push(String(chunk));
      return true;
    });
    const app = appFor({ NODE_ENV: 'development', LOG_LEVEL: 'info' }, { inviteDelivery });
    const owner = await registerOwner(app);
    const email = `secret-${crypto.randomUUID()}@test.dev`;
    const invite = await request(app)
      .post('/api/v1/rbac/invites')
      .set(owner)
      .send({ email, role: 'analyst' });
    vi.restoreAllMocks();
    expect(invite.status).toBe(201);
    const token = invite.body.data.inviteToken;

    expect(delivered).toEqual([
      expect.objectContaining({ email, role: 'analyst', inviteUrl: invite.body.data.inviteUrl }),
    ]);
    expect(writes.join('')).not.toContain(token);
    const stored = await mongoose.connection.collection('invites').findOne({ email });
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored?.['tokenHash']).toBe(crypto.createHash('sha256').update(token).digest('hex'));
  });
});

describe('a failing delivery port', () => {
  it('does not fail the invitation; the inviter still gets the link and the failure is logged', async () => {
    const logger = createLogger('silent');
    const warn = vi.spyOn(logger, 'warn');
    const inviteDelivery = {
      deliver: vi.fn(async () => {
        throw new Error('smtp down');
      }),
    };
    const app = appFor({}, { inviteDelivery, logger });
    const owner = await registerOwner(app);
    const res = await request(app)
      .post('/api/v1/rbac/invites')
      .set(owner)
      .send({ email: `undelivered-${crypto.randomUUID()}@test.dev`, role: 'analyst' });
    expect(res.status).toBe(201);
    expect(res.body.data.inviteUrl).toContain('#token=');
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ err: 'smtp down', inviteId: res.body.data.invite.id }),
      'Invitation delivery failed'
    );
  });
});

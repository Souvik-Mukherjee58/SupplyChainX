// Purpose: Real-time channel: JWT handshake (auth field or header), org-room isolation, reconnect catch-up, sync acks, and relaying pub/sub messages between replicas.
import http from 'node:http';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { io as connectClient } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { NOTIFICATION_TYPES } from '@supplychainx/shared/domain';
import { authRepository } from '../../src/modules/auth/repository.js';
import { clearTokenStateCache } from '../../src/modules/auth/tokenVersionService.js';
import { Notification } from '../../src/modules/notifications/model.js';
import {
  attachSocketServer,
  emitToOrg,
  publishOrgNotification,
  relayNotificationMessage,
} from '../../src/realtime/socket.js';

const ORG_A = new mongoose.Types.ObjectId();
const ORG_B = new mongoose.Types.ObjectId();

/** @type {http.Server} */
let server;
/** @type {import('socket.io').Server} */
let io;
let url = '';
/** @type {ReturnType<typeof loadConfig>} */
let config;
/** @type {import('socket.io-client').Socket[]} */
const clients = [];

beforeAll(async () => {
  config = loadConfig(process.env);
  server = http.createServer();
  io = attachSocketServer(server, config, { debug: () => {}, warn: () => {} });
  await new Promise((resolve) => server.listen(0, () => resolve(undefined)));
  const address = server.address();
  url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

// Since G3 a socket handshake checks the token's version against the user's. The tokens here
// are for users this file does not create, so the check reports an active user at version 0.
beforeEach(() => {
  vi.spyOn(authRepository, 'findTokenState').mockResolvedValue({ tokenVersion: 0, isActive: true });
  clearTokenStateCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  for (const c of clients) c.close();
  await new Promise((resolve) => io.close(() => resolve(undefined)));
});

/** @param {mongoose.Types.ObjectId} orgId */
const tokenFor = (orgId) =>
  jwt.sign(
    {
      sub: String(new mongoose.Types.ObjectId()),
      orgId: String(orgId),
      role: 'owner',
      email: 'x@t.dev',
    },
    config.JWT_ACCESS_SECRET,
    { expiresIn: '5m' }
  );

/** @param {Record<string, unknown>} options */
function connect(options) {
  const client = connectClient(url, { transports: ['websocket'], reconnection: false, ...options });
  clients.push(client);
  return client;
}

/** @param {import('socket.io-client').Socket} client */
const connected = (client) =>
  new Promise((resolve, reject) => {
    client.once('connect', () => resolve(undefined));
    client.once('connect_error', (/** @type {Error} */ e) => reject(e));
  });

/** @param {import('socket.io-client').Socket} client @param {string} event */
const next = (client, event) => new Promise((resolve) => client.once(event, resolve));

async function seedNotification(/** @type {mongoose.Types.ObjectId} */ orgId, title = 'Low stock') {
  const [doc] = await Notification.create([
    { orgId, type: NOTIFICATION_TYPES[0], title, message: 'Reorder soon' },
  ]);
  return doc;
}

describe('socket handshake', () => {
  it('accepts a token in the auth field or as a Bearer header', async () => {
    await connected(connect({ auth: { token: `Bearer ${tokenFor(ORG_A)}` } }));
    await connected(connect({ extraHeaders: { Authorization: `Bearer ${tokenFor(ORG_A)}` } }));
  });

  it.each([
    ['no token', {}],
    ['a forged token', { auth: { token: jwt.sign({ orgId: 'x' }, 'not-the-secret-xxxxxxxx') } }],
    ['a string payload', { auth: { token: jwt.sign('just-a-string', 'unused') } }],
  ])('refuses %s with UNAUTHORIZED', async (_name, options) => {
    await expect(connected(connect(options))).rejects.toThrow('UNAUTHORIZED');
  });
});

describe('org rooms and catch-up', () => {
  it('a reconnecting client receives what it missed, and only its own org', async () => {
    const since = new Date(Date.now() - 1000).toISOString();
    await seedNotification(ORG_A, 'For A');
    await seedNotification(ORG_B, 'For B');
    const client = connect({ auth: { token: tokenFor(ORG_A), since } });
    const synced = /** @type {Promise<any>} */ (next(client, 'notifications:synced'));
    await connected(client);
    const { notifications } = await synced;
    expect(notifications.map((/** @type {any} */ n) => n.title)).toEqual(['For A']);
  });

  it('an unusable catch-up time is logged, and the connection still works', async () => {
    const client = connect({ auth: { token: tokenFor(ORG_A), since: 'not-a-date' } });
    await connected(client);
    const ack = await client.timeout(3000).emitWithAck('notifications:sync', {});
    expect(ack).toMatchObject({ success: true });
  });

  it('notifications:sync acknowledges with the count, or with the error', async () => {
    await seedNotification(ORG_A);
    const client = connect({ auth: { token: tokenFor(ORG_A) } });
    await connected(client);
    const ok = await client.timeout(3000).emitWithAck('notifications:sync', { since: null });
    expect(ok).toEqual({ success: true, count: 1 });
    const bad = await client.timeout(3000).emitWithAck('notifications:sync', { since: 'nope' });
    expect(bad.success).toBe(false);
    expect(typeof bad.error).toBe('string');
  });

  it('emitToOrg reaches the org room only', async () => {
    const a = connect({ auth: { token: tokenFor(ORG_A) } });
    const b = connect({ auth: { token: tokenFor(ORG_B) } });
    await Promise.all([connected(a), connected(b)]);
    const gotB = vi.fn();
    b.on('notification:created', gotB);
    const gotA = next(a, 'notification:created');
    emitToOrg(io, ORG_A, 'notification:created', { title: 'only A' });
    expect(await gotA).toEqual({ title: 'only A' });
    await new Promise((r) => setTimeout(r, 100));
    expect(gotB).not.toHaveBeenCalled();
    expect(() => emitToOrg(null, ORG_A, 'x', {})).not.toThrow();
    expect(() => emitToOrg(io, null, 'x', {})).not.toThrow();
  });
});

describe('pub/sub between replicas', () => {
  it('publishes only on a ready client, as JSON with the org id', async () => {
    const publish = vi.fn(async () => 1);
    expect(await publishOrgNotification(null, ORG_A, 'e', {})).toBe(false);
    expect(
      await publishOrgNotification(
        /** @type {any} */ ({ status: 'reconnecting', publish }),
        ORG_A,
        'e',
        {}
      )
    ).toBe(false);
    expect(
      await publishOrgNotification(/** @type {any} */ ({ status: 'ready', publish }), ORG_A, 'e', {
        n: 1,
      })
    ).toBe(true);
    expect(publish).toHaveBeenCalledWith(
      'supplychainx:org_notifications',
      JSON.stringify({ orgId: String(ORG_A), eventName: 'e', payload: { n: 1 } })
    );
  });

  it('relays a well-formed message to the org room and drops anything else', async () => {
    const warn = vi.fn();
    const emit = vi.fn();
    const fakeIo = /** @type {any} */ ({ to: vi.fn(() => ({ emit })) });
    const raw = JSON.stringify({
      orgId: 'o1',
      eventName: 'notification:created',
      payload: { a: 1 },
    });

    expect(relayNotificationMessage(fakeIo, raw, { warn })).toBe(true);
    expect(fakeIo.to).toHaveBeenCalledWith('org:o1');
    expect(emit).toHaveBeenCalledWith('notification:created', { a: 1 });

    expect(relayNotificationMessage(fakeIo, JSON.stringify({ orgId: 'o1' }), { warn })).toBe(false);
    expect(relayNotificationMessage(fakeIo, '{not json', { warn })).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(String) }),
      'Invalid pubsub notification payload'
    );
    expect(relayNotificationMessage(fakeIo, undefined)).toBe(false);
    expect(emit).toHaveBeenCalledTimes(1);
  });
});

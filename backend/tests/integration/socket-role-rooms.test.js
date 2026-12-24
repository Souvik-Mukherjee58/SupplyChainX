// Purpose: G2. Live notifications reach only the users they are addressed to: users whose role is in recipientRoles, or the one recipient user. A role change moves a user's open sockets to the new role's room at once; deactivating a user disconnects their sockets. Runs a real Socket.IO server and clients.
import crypto from 'node:crypto';
import http from 'node:http';
import { INVENTORY_ALERT_ROLES, SHIPMENT_ALERT_ROLES } from '@supplychainx/shared/domain';
import { io as ioClient } from 'socket.io-client';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import {
  attachSocketServer,
  emitNotification,
  relayNotificationMessage,
} from '../../src/realtime/socket.js';

const PASSWORD = 'StrongPassword123!';
const SETTLE_MS = 300;

/** @type {{ app: import('express').Express, server: http.Server, io: any, url: string }} */
let ctx;
/** @type {import('socket.io-client').Socket[]} */
let clients = [];

/** @param {string} url @param {string} token */
function connect(url, token) {
  return new Promise((resolve, reject) => {
    const client = ioClient(url, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
    });
    client.on('connect', () => resolve(client));
    client.on('connect_error', reject);
    clients.push(client);
  });
}

/** Events a client receives from now on. @param {import('socket.io-client').Socket} client */
function inbox(client) {
  /** @type {any[]} */
  const got = [];
  client.on('notification:created', (n) => got.push(n));
  return got;
}

const settle = () => new Promise((r) => setTimeout(r, SETTLE_MS));

/** @param {Record<string, string>} owner @param {string} role */
async function member(owner, role) {
  const invite = await request(ctx.app)
    .post('/api/v1/rbac/invites')
    .set(owner)
    .send({ email: `${role}-${crypto.randomUUID()}@test.dev`, role });
  const accepted = await request(ctx.app)
    .post('/api/v1/auth/accept-invite')
    .send({ token: invite.body.data.inviteToken, name: role, password: PASSWORD });
  return { id: accepted.body.data.user.id, token: accepted.body.data.accessToken };
}

async function org() {
  const reg = await request(ctx.app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Rooms ${crypto.randomUUID()}`,
      name: 'Owner',
      email: `o-${crypto.randomUUID()}@test.dev`,
      password: PASSWORD,
    });
  const owner = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  return {
    orgId: reg.body.data.user.orgId,
    owner,
    ownerToken: reg.body.data.accessToken,
    inventory: await member(owner, 'inventory_manager'),
    warehouse: await member(owner, 'warehouse_manager'),
  };
}

/** @param {string} orgId @param {Record<string, unknown>} extra */
const note = (orgId, extra) => ({
  _id: crypto.randomUUID(),
  orgId,
  type: 'system',
  title: 't',
  message: 'm',
  ...extra,
});

beforeEach(async () => {
  const config = loadConfig(process.env);
  const app = createApp({ config, authRateLimitMax: 1000 });
  const server = http.createServer(app);
  const io = attachSocketServer(server, config);
  app.locals.io = io;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  ctx = { app, server, io, url: `http://127.0.0.1:${address.port}` };
  clients = [];
});

afterEach(async () => {
  for (const c of clients) c.disconnect();
  await new Promise((resolve) => ctx.io.close(() => resolve(undefined)));
});

describe('live notifications by role and user (G2)', () => {
  it('reach only the users whose role is a recipient', async () => {
    const o = await org();
    const inv = inbox(await connect(ctx.url, o.inventory.token));
    const wh = inbox(await connect(ctx.url, o.warehouse.token));
    emitNotification(ctx.io, note(o.orgId, { recipientRoles: [...INVENTORY_ALERT_ROLES] }));
    await settle();
    expect(inv).toHaveLength(1);
    expect(wh).toHaveLength(0);
  });

  it('the cross-replica relay routes the same way', async () => {
    const o = await org();
    const inv = inbox(await connect(ctx.url, o.inventory.token));
    const wh = inbox(await connect(ctx.url, o.warehouse.token));
    const payload = note(o.orgId, { recipientRoles: [...SHIPMENT_ALERT_ROLES] });
    relayNotificationMessage(
      ctx.io,
      JSON.stringify({ orgId: o.orgId, eventName: 'notification:created', payload })
    );
    await settle();
    expect(inv).toHaveLength(0);
    expect(wh).toHaveLength(1);
  });

  it('a notification for one user reaches only that user', async () => {
    const o = await org();
    const owner = inbox(await connect(ctx.url, o.ownerToken));
    const wh = inbox(await connect(ctx.url, o.warehouse.token));
    emitNotification(
      ctx.io,
      note(o.orgId, { recipientRoles: [...INVENTORY_ALERT_ROLES], recipientUserId: o.warehouse.id })
    );
    await settle();
    expect(wh).toHaveLength(1);
    expect(owner).toHaveLength(0);
  });

  it('another org never receives it, even with the same role', async () => {
    const a = await org();
    const b = await org();
    const invB = inbox(await connect(ctx.url, b.inventory.token));
    emitNotification(ctx.io, note(a.orgId, { recipientRoles: [...INVENTORY_ALERT_ROLES] }));
    await settle();
    expect(invB).toHaveLength(0);
  });

  it('a role change moves the user’s open sockets to the new role at once', async () => {
    const o = await org();
    const inv = inbox(await connect(ctx.url, o.inventory.token));
    const res = await request(ctx.app)
      .patch(`/api/v1/rbac/users/${o.inventory.id}/role`)
      .set(o.owner)
      .send({ role: 'warehouse_manager' });
    expect(res.status).toBe(200);
    emitNotification(ctx.io, note(o.orgId, { recipientRoles: ['inventory_manager'] }));
    emitNotification(ctx.io, note(o.orgId, { recipientRoles: ['warehouse_manager'] }));
    await settle();
    expect(inv.map((n) => n.recipientRoles[0])).toEqual(['warehouse_manager']);
  });

  it('deactivating a user disconnects their sockets', async () => {
    const o = await org();
    const client = await connect(ctx.url, o.warehouse.token);
    const disconnected = new Promise((resolve) => client.on('disconnect', resolve));
    const res = await request(ctx.app)
      .patch(`/api/v1/rbac/users/${o.warehouse.id}/status`)
      .set(o.owner)
      .send({ isActive: false });
    expect(res.status).toBe(200);
    await expect(
      Promise.race([
        disconnected,
        settle().then(() => Promise.reject(new Error('still connected'))),
      ])
    ).resolves.toBeDefined();
  });
});

describe('notifications:sync after a role change (audit A2)', () => {
  it('syncs what the new role may see, not the old one', async () => {
    const o = await org();
    const { notificationRepository } =
      await import('../../src/modules/notifications/repository.js');
    const base = { orgId: o.orgId, type: 'system', severity: 'info', message: 'm', metadata: {} };
    await notificationRepository.create({
      ...base,
      title: 'for inventory',
      recipientRoles: ['inventory_manager'],
    });
    await notificationRepository.create({
      ...base,
      title: 'for warehouse',
      recipientRoles: ['warehouse_manager'],
    });
    const client = /** @type {any} */ (await connect(ctx.url, o.inventory.token));
    const res = await request(ctx.app)
      .patch(`/api/v1/rbac/users/${o.inventory.id}/role`)
      .set(o.owner)
      .send({ role: 'warehouse_manager' });
    expect(res.status).toBe(200);
    const synced = new Promise((resolve) => client.once('notifications:synced', resolve));
    await client.timeout(3000).emitWithAck('notifications:sync', { since: null });
    const { notifications } = /** @type {any} */ (await synced);
    expect(notifications.map((/** @type {any} */ n) => n.title)).toEqual(['for warehouse']);
  });
});

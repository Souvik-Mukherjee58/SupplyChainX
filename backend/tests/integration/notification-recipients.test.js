// Purpose: F14. A user sees only notifications addressed to their role (recipientRoles), in the list, the unread count, mark-read and the socket catch-up; and read state is per user, so one person reading an alert does not mark it read for everyone else.
import crypto from 'node:crypto';
import { INVENTORY_ALERT_ROLES, SHIPMENT_ALERT_ROLES } from '@supplychainx/shared/domain';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { notificationRepository } from '../../src/modules/notifications/repository.js';

const PASSWORD = 'StrongPassword123!';

/** @type {import('express').Express} */
let app;
/** @type {Record<string, Record<string, string>>} */
const auth = {};
/** @type {string} */
let orgId;
/** @type {{ inventory: string, shipment: string }} */
const ids = { inventory: '', shipment: '' };

/** @param {Record<string, string>} inviter @param {string} role */
async function inviteAndAccept(inviter, role) {
  const invite = await request(app)
    .post('/api/v1/rbac/invites')
    .set(inviter)
    .send({ email: `${role}-${crypto.randomUUID()}@test.dev`, role });
  expect(invite.status).toBe(201);
  const accepted = await request(app)
    .post('/api/v1/auth/accept-invite')
    .send({ token: invite.body.data.inviteToken, name: role, password: PASSWORD });
  expect(accepted.status).toBe(201);
  return { Authorization: `Bearer ${accepted.body.data.accessToken}` };
}

/** @param {string} who */
async function list(who) {
  const res = await request(app)
    .get('/api/v1/notifications')
    .set(auth[who] ?? {});
  expect(res.status).toBe(200);
  return {
    ids: res.body.data.notifications.map((/** @type {any} */ n) => String(n._id)).sort(),
    read: Object.fromEntries(
      res.body.data.notifications.map((/** @type {any} */ n) => [String(n._id), n.isRead])
    ),
    unreadCount: res.body.data.unreadCount,
  };
}

// The shared test setup empties every collection after each test, so each test gets a fresh org.
beforeEach(async () => {
  app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Recipients ${crypto.randomUUID()}`,
      name: 'Owner',
      email: `owner-${crypto.randomUUID()}@test.dev`,
      password: PASSWORD,
    });
  orgId = reg.body.data.user.orgId;
  auth['owner'] = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  auth['inventory'] = await inviteAndAccept(auth['owner'], 'inventory_manager');
  auth['warehouse'] = await inviteAndAccept(auth['owner'], 'warehouse_manager');

  const base = { orgId, severity: 'warning', message: 'm', metadata: {} };
  const inv = await notificationRepository.create({
    ...base,
    type: 'low_stock_reorder',
    title: 'Low stock',
    recipientRoles: [...INVENTORY_ALERT_ROLES],
  });
  const ship = await notificationRepository.create({
    ...base,
    type: 'shipment_delayed',
    title: 'Shipment delayed',
    recipientRoles: [...SHIPMENT_ALERT_ROLES],
  });
  ids.inventory = String(inv._id);
  ids.shipment = String(ship._id);
});

describe('notification recipients (F14)', () => {
  it('each role lists only notifications addressed to it, and counts only those as unread', async () => {
    expect(await list('owner')).toMatchObject({
      ids: [ids.inventory, ids.shipment].sort(),
      unreadCount: 2,
    });
    expect(await list('inventory')).toMatchObject({ ids: [ids.inventory], unreadCount: 1 });
    expect(await list('warehouse')).toMatchObject({ ids: [ids.shipment], unreadCount: 1 });
  });

  it('a user cannot mark read a notification not addressed to their role', async () => {
    const res = await request(app)
      .patch(`/api/v1/notifications/${ids.inventory}/read`)
      .set(auth['warehouse'] ?? {});
    expect(res.status).toBe(404);
  });

  it('read state is per user: one reader does not mark it read for the others', async () => {
    const res = await request(app)
      .patch(`/api/v1/notifications/${ids.inventory}/read`)
      .set(auth['owner'] ?? {});
    expect(res.status).toBe(200);
    expect(res.body.data.isRead).toBe(true);

    const owner = await list('owner');
    expect(owner.read[ids.inventory]).toBe(true);
    expect(owner.unreadCount).toBe(1);
    const inventory = await list('inventory');
    expect(inventory.read[ids.inventory]).toBe(false);
    expect(inventory.unreadCount).toBe(1);
  });

  it('mark-all-read covers only the caller, and only what they can see', async () => {
    const res = await request(app)
      .post('/api/v1/notifications/read-all')
      .set(auth['warehouse'] ?? {});
    expect(res.status).toBe(200);
    expect(res.body.data.modifiedCount).toBe(1);
    expect((await list('warehouse')).unreadCount).toBe(0);
    // The owner still has the shipment alert unread; the inventory manager is untouched.
    expect((await list('owner')).read[ids.shipment]).toBe(false);
    expect((await list('inventory')).unreadCount).toBe(1);
  });

  it('the socket catch-up returns only notifications addressed to the role', async () => {
    const missed = await notificationRepository.findSince({
      orgId,
      role: 'warehouse_manager',
      since: new Date(Date.now() - 60_000),
    });
    expect(missed.map((n) => String(n._id))).toEqual([ids.shipment]);
  });
});

describe('a notification for one user (G2)', () => {
  it('is listed for that user only, whatever their role', async () => {
    const me = await request(app)
      .get('/api/v1/auth/me')
      .set(auth['warehouse'] ?? {});
    const warehouseUserId = me.body.data.id ?? me.body.data.user?.id;
    expect(warehouseUserId).toBeTruthy();
    const forWarehouse = await notificationRepository.create({
      orgId,
      severity: 'info',
      type: 'system',
      title: 'Just for you',
      message: 'm',
      metadata: {},
      recipientRoles: [...INVENTORY_ALERT_ROLES],
      recipientUserId: warehouseUserId,
    });
    const id = String(forWarehouse._id);
    expect((await list('warehouse')).ids).toContain(id);
    expect((await list('owner')).ids).not.toContain(id);
    expect((await list('inventory')).ids).not.toContain(id);
  });
});

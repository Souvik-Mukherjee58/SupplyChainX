import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { PERMISSIONS, ROLES, hasPermission } from '../../src/modules/rbac/schema.js';

function buildApp() {
  return createApp({ config: loadConfig(process.env) });
}

const RESOURCE_ACTIONS = [
  ['users', 'read'],
  ['users', 'invite'],
  ['users', 'update_role'],
  ['audit', 'read'],
  ['warehouses', 'read'],
  ['warehouses', 'create'],
  ['warehouses', 'update'],
  ['warehouses', 'delete'],
  ['suppliers', 'read'],
  ['suppliers', 'create'],
  ['suppliers', 'update'],
  ['suppliers', 'delete'],
  ['products', 'read'],
  ['products', 'create'],
  ['products', 'update'],
  ['products', 'delete'],
  ['inventory', 'read'],
  ['inventory', 'move'],
  ['requisitions', 'read'],
  ['requisitions', 'create'],
  ['requisitions', 'approve'],
  ['requisitions', 'reject'],
  ['purchase_orders', 'read'],
  ['purchase_orders', 'create'],
  ['purchase_orders', 'receive'],
  ['purchase_orders', 'close'],
  ['dashboard', 'read'],
  ['forecasts', 'read'],
  ['notifications', 'read'],
  ['notifications', 'update'],
  ['shipments', 'read'],
  ['shipments', 'create'],
  ['shipments', 'update'],
  ['shipments', 'delete'],
  ['analytics', 'read'],
  ['anomalies', 'read'],
  ['anomalies', 'acknowledge'],
  ['dlq', 'read'],
  ['dlq', 'replay'],
];

const MATRIX_CASES = ROLES.flatMap((role) =>
  RESOURCE_ACTIONS.map(([resource, action]) => ({
    role,
    resource,
    action,
    expected: Boolean(PERMISSIONS[role]?.[resource]?.includes(action)),
  }))
);

const HTTP_ENDPOINTS = [
  {
    label: 'GET /api/v1/warehouses',
    method: 'get',
    path: '/api/v1/warehouses',
    resource: 'warehouses',
    action: 'read',
  },
  {
    label: 'POST /api/v1/warehouses',
    method: 'post',
    path: '/api/v1/warehouses',
    body: {
      code: 'WH-RB',
      name: 'RB Hub',
      location: { city: 'Pune', country: 'IN' },
      capacityUnits: 100,
    },
    resource: 'warehouses',
    action: 'create',
  },
  {
    label: 'POST /api/v1/suppliers',
    method: 'post',
    path: '/api/v1/suppliers',
    body: {
      code: 'SUP-RB',
      name: 'RB Sup',
      category: 'parts',
      contact: { name: 'A', email: 'a@b.test' },
      leadTimeDays: 3,
    },
    resource: 'suppliers',
    action: 'create',
  },
  {
    label: 'POST /api/v1/products',
    method: 'post',
    path: '/api/v1/products',
    body: {
      sku: 'SKU-RB',
      name: 'RB Item',
      category: 'parts',
      unit: 'unit',
      unitCostPaise: 500,
      reorderPoint: 5,
      safetyStock: 2,
    },
    resource: 'products',
    action: 'create',
  },
  {
    label: 'GET /api/v1/audit',
    method: 'get',
    path: '/api/v1/audit',
    resource: 'audit',
    action: 'read',
  },
  {
    label: 'GET /api/v1/rbac/users',
    method: 'get',
    path: '/api/v1/rbac/users',
    resource: 'users',
    action: 'read',
  },
  {
    label: 'POST /api/v1/rbac/invites',
    method: 'post',
    path: '/api/v1/rbac/invites',
    body: { email: 'newuser@rbac.test', role: 'analyst' },
    resource: 'users',
    action: 'invite',
  },
  {
    label: 'GET /api/v1/inventory/balances',
    method: 'get',
    path: '/api/v1/inventory/balances',
    resource: 'inventory',
    action: 'read',
  },
  {
    label: 'GET /api/v1/procurement/requisitions',
    method: 'get',
    path: '/api/v1/procurement/requisitions',
    resource: 'requisitions',
    action: 'read',
  },
  {
    label: 'GET /api/v1/procurement/purchase-orders',
    method: 'get',
    path: '/api/v1/procurement/purchase-orders',
    resource: 'purchase_orders',
    action: 'read',
  },
  {
    label: 'GET /api/v1/dashboard/summary',
    method: 'get',
    path: '/api/v1/dashboard/summary',
    resource: 'dashboard',
    action: 'read',
  },
  {
    label: 'GET /api/v1/notifications',
    method: 'get',
    path: '/api/v1/notifications',
    resource: 'notifications',
    action: 'read',
  },
  {
    label: 'GET /api/v1/shipments',
    method: 'get',
    path: '/api/v1/shipments',
    resource: 'shipments',
    action: 'read',
  },
  {
    label: 'GET /api/v1/analytics/overview',
    method: 'get',
    path: '/api/v1/analytics/overview',
    resource: 'analytics',
    action: 'read',
  },
  {
    label: 'GET /api/v1/anomalies',
    method: 'get',
    path: '/api/v1/anomalies',
    resource: 'anomalies',
    action: 'read',
  },
  {
    label: 'GET /api/v1/dlq',
    method: 'get',
    path: '/api/v1/dlq',
    resource: 'dlq',
    action: 'read',
  },
];

const HTTP_CASES = ROLES.flatMap((role) =>
  HTTP_ENDPOINTS.map((ep) => ({
    role,
    ...ep,
    allowed: hasPermission(role, ep.resource, ep.action),
  }))
);

describe('RBAC Permission Table (1.4)', () => {
  it('defines a single authoritative permission table covering all 6 roles', () => {
    expect(ROLES).toEqual([
      'owner',
      'supply_chain_manager',
      'procurement_manager',
      'inventory_manager',
      'warehouse_manager',
      'analyst',
    ]);
    for (const role of ROLES) {
      expect(PERMISSIONS[role]).toBeDefined();
    }
    expect(hasPermission('unknown_role', 'warehouses', 'read')).toBe(false);
  });

  it.each(MATRIX_CASES)(
    'hasPermission($role, $resource, $action) -> $expected',
    ({ role, resource, action, expected }) => {
      expect(hasPermission(role, resource, action)).toBe(expected);
    }
  );
});

describe('RBAC HTTP Enforcement Matrix (1.4)', () => {
  let app;
  let tokens;
  let ownerUserId;
  let analystUserId;

  beforeEach(async () => {
    app = buildApp();
    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'RBAC Matrix Org',
      name: 'Owner',
      email: 'owner@rbacmatrix.test',
      password: 'StrongPassword123!',
    });
    tokens = { owner: reg.body.data.accessToken };
    ownerUserId = reg.body.data.user.id;

    for (const role of ROLES.filter((r) => r !== 'owner')) {
      const inv = await request(app)
        .post('/api/v1/rbac/invites')
        .set('Authorization', `Bearer ${tokens.owner}`)
        .send({ email: `${role}@rbacmatrix.test`, role });
      const acc = await request(app)
        .post('/api/v1/auth/accept-invite')
        .send({
          token: inv.body.data.inviteToken,
          name: `User ${role}`,
          password: 'StrongPassword123!',
        });
      tokens[role] = acc.body.data.accessToken;
      if (role === 'analyst') {
        analystUserId = acc.body.data.user.id;
      }
    }
  });

  it.each(HTTP_CASES)(
    '$role calling $label -> allowed=$allowed',
    async ({ role, method, path, body, allowed }) => {
      const req = request(app)[method](path).set('Authorization', `Bearer ${tokens[role]}`);
      const res = body ? await req.send(body) : await req;
      if (allowed) {
        expect(res.status).toBeLessThan(300);
      } else {
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
    }
  );

  it('lists users, lists pending invites, updates user role, and prevents self-role change', async () => {
    const usersRes = await request(app)
      .get('/api/v1/rbac/users')
      .set('Authorization', `Bearer ${tokens.owner}`);
    expect(usersRes.status).toBe(200);
    expect(usersRes.body.data).toHaveLength(6);

    const invitesRes = await request(app)
      .get('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${tokens.owner}`);
    expect(invitesRes.status).toBe(200);

    const roleUpdate = await request(app)
      .patch(`/api/v1/rbac/users/${analystUserId}/role`)
      .set('Authorization', `Bearer ${tokens.owner}`)
      .send({ role: 'warehouse_manager' });
    expect(roleUpdate.status).toBe(200);
    expect(roleUpdate.body.data.role).toBe('warehouse_manager');

    const selfUpdate = await request(app)
      .patch(`/api/v1/rbac/users/${ownerUserId}/role`)
      .set('Authorization', `Bearer ${tokens.owner}`)
      .send({ role: 'analyst' });
    expect(selfUpdate.status).toBe(400);
    expect(selfUpdate.body.error.code).toBe('SELF_ROLE_CHANGE');
  });

  it('returns 400 on unknown query parameters on /rbac/users and /audit', async () => {
    const badUsersQuery = await request(app)
      .get('/api/v1/rbac/users?bogus=1')
      .set('Authorization', `Bearer ${tokens.owner}`);
    expect(badUsersQuery.status).toBe(400);

    const badAuditQuery = await request(app)
      .get('/api/v1/audit?bogus=1')
      .set('Authorization', `Bearer ${tokens.owner}`);
    expect(badAuditQuery.status).toBe(400);
  });
});

import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { PERMISSIONS, ROLES, hasPermission } from '../../src/modules/rbac/schema.js';

function buildApp() {
  return createApp({ config: loadConfig(process.env) });
}

describe('RBAC Matrix (1.4)', () => {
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
  });

  it('verifies role x resource x action matrix accurately', () => {
    // owner has all permissions
    expect(hasPermission('owner', 'users', 'invite')).toBe(true);
    expect(hasPermission('owner', 'warehouses', 'delete')).toBe(true);
    expect(hasPermission('owner', 'purchase_orders', 'receive')).toBe(true);

    // analyst is strictly read-only
    expect(hasPermission('analyst', 'dashboard', 'read')).toBe(true);
    expect(hasPermission('analyst', 'warehouses', 'read')).toBe(true);
    expect(hasPermission('analyst', 'warehouses', 'create')).toBe(false);
    expect(hasPermission('analyst', 'inventory', 'move')).toBe(false);
    expect(hasPermission('analyst', 'requisitions', 'approve')).toBe(false);
    expect(hasPermission('analyst', 'users', 'invite')).toBe(false);

    // warehouse_manager can move inventory and receive POs, cannot approve requisitions
    expect(hasPermission('warehouse_manager', 'inventory', 'move')).toBe(true);
    expect(hasPermission('warehouse_manager', 'purchase_orders', 'receive')).toBe(true);
    expect(hasPermission('warehouse_manager', 'requisitions', 'approve')).toBe(false);
    expect(hasPermission('warehouse_manager', 'purchase_orders', 'create')).toBe(false);

    // procurement_manager can approve requisitions & create POs, cannot move inventory
    expect(hasPermission('procurement_manager', 'requisitions', 'approve')).toBe(true);
    expect(hasPermission('procurement_manager', 'purchase_orders', 'create')).toBe(true);
    expect(hasPermission('procurement_manager', 'inventory', 'move')).toBe(false);

    // inventory_manager can create/update products and move inventory, cannot approve requisitions
    expect(hasPermission('inventory_manager', 'products', 'create')).toBe(true);
    expect(hasPermission('inventory_manager', 'inventory', 'move')).toBe(true);
    expect(hasPermission('inventory_manager', 'requisitions', 'approve')).toBe(false);

    // supply_chain_manager can invite users and approve requisitions, cannot delete products
    expect(hasPermission('supply_chain_manager', 'users', 'invite')).toBe(true);
    expect(hasPermission('supply_chain_manager', 'requisitions', 'approve')).toBe(true);
    expect(hasPermission('supply_chain_manager', 'products', 'delete')).toBe(false);
  });

  it('enforces requirePermission on HTTP endpoints across roles', async () => {
    const app = buildApp();
    const regRes = await request(app).post('/api/v1/auth/register').send({
      orgName: 'RBAC Org',
      name: 'Owner',
      email: 'owner@rbac.test',
      password: 'StrongPassword123!',
    });
    const ownerToken = regRes.body.data.accessToken;

    // Invite an analyst
    const inviteRes = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: 'analyst@rbac.test', role: 'analyst' });

    const acceptRes = await request(app).post('/api/v1/auth/accept-invite').send({
      token: inviteRes.body.data.inviteToken,
      name: 'Analyst User',
      password: 'StrongPassword123!',
    });
    const analystToken = acceptRes.body.data.accessToken;

    // Analyst cannot invite users
    const forbiddenInvite = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${analystToken}`)
      .send({ email: 'other@rbac.test', role: 'analyst' });
    expect(forbiddenInvite.status).toBe(403);
    expect(forbiddenInvite.body.error.code).toBe('FORBIDDEN');

    // Analyst can read audit logs
    const auditRes = await request(app)
      .get('/api/v1/audit')
      .set('Authorization', `Bearer ${analystToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.data.length).toBeGreaterThanOrEqual(2);
  });
});

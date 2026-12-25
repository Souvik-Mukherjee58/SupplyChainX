// Purpose: J6 / audit-2 G16. Hard-deleting a shipment takes its own permission (shipments:delete, owners only), not shipments:update: roles that track and edit shipments cannot erase shipment history.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { setupPoForOrg } from '../helpers/poFixture.js';

describe('shipment delete permission (G16)', () => {
  it('a supply chain manager cannot delete a shipment; the owner can', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const org = await setupPoForOrg(app, `g16-${crypto.randomUUID()}@shp.test`, 'G16 Org');
    const owner = { Authorization: `Bearer ${org.token}` };
    const invite = await request(app)
      .post('/api/v1/rbac/invites')
      .set(owner)
      .send({ email: `scm-${crypto.randomUUID()}@test.dev`, role: 'supply_chain_manager' });
    const accepted = await request(app).post('/api/v1/auth/accept-invite').send({
      token: invite.body.data.inviteToken,
      name: 'SCM',
      password: 'StrongPassword123!',
    });
    const manager = { Authorization: `Bearer ${accepted.body.data.accessToken}` };
    const shp = await request(app)
      .post('/api/v1/shipments')
      .set(owner)
      .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' });

    const byManager = await request(app)
      .delete(`/api/v1/shipments/${shp.body.data._id}`)
      .set(manager);
    expect(byManager.status).toBe(403);
    const byOwner = await request(app).delete(`/api/v1/shipments/${shp.body.data._id}`).set(owner);
    expect(byOwner.status).toBe(200);
  });
});

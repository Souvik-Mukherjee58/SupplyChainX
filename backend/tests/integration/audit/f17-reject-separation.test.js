// Purpose: J5 / audit-1 F17. Rejecting a requisition follows the same separation of duties as approving it: neither the requester nor the user who submitted it may reject it (an auto-reorder draft has a system requester, so the submitter rule is the one that applies).
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';

const PASSWORD = 'StrongPassword123!';

describe('reject separation of duties (F17)', () => {
  it('the submitter cannot reject; a third user can', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'F17',
        name: 'Owner',
        email: `f17-${crypto.randomUUID()}@test.dev`,
        password: PASSWORD,
      });
    const owner = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const member = async () => {
      const invite = await request(app)
        .post('/api/v1/rbac/invites')
        .set(owner)
        .send({ email: `pm-${crypto.randomUUID()}@test.dev`, role: 'procurement_manager' });
      const accepted = await request(app)
        .post('/api/v1/auth/accept-invite')
        .send({ token: invite.body.data.inviteToken, name: 'PM', password: PASSWORD });
      return { Authorization: `Bearer ${accepted.body.data.accessToken}` };
    };
    const [pm1, pm2] = [await member(), await member()];
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(owner)
      .send({
        code: 'WH-F17',
        name: 'Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 100,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set(owner)
      .send({ sku: 'SKU-F17', name: 'Part', category: 'parts', unitCostPaise: 100 });
    const draft = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set(owner)
      .send({
        warehouseId: wh.body.data._id,
        items: [{ productId: prod.body.data._id, quantity: 3 }],
      });
    const submitted = await request(app)
      .post(`/api/v1/procurement/requisitions/${draft.body.data._id}/submit`)
      .set(pm1)
      .send({ version: draft.body.data.version });
    expect(submitted.status).toBe(200);

    const bySubmitter = await request(app)
      .post(`/api/v1/procurement/requisitions/${draft.body.data._id}/reject`)
      .set(pm1)
      .send({ version: submitted.body.data.version, reason: 'not needed' });
    expect(bySubmitter.status).toBe(403);
    expect(bySubmitter.body.error.code).toBe('SELF_APPROVAL_FORBIDDEN');

    const byOther = await request(app)
      .post(`/api/v1/procurement/requisitions/${draft.body.data._id}/reject`)
      .set(pm2)
      .send({ version: submitted.body.data.version, reason: 'not needed' });
    expect(byOther.status).toBe(200);
  });
});

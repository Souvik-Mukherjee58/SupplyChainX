// Purpose: J3 / review R13. Every role that works with products and reorders can read the org's reorder settings (the service level and review period behind automatic quantities); only roles that may change the org can change them.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';

describe('reorder settings access (R13)', () => {
  it('procurement and inventory managers can read them; only the owner can change them', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'R13',
        name: 'Owner',
        email: `r13-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const owner = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const member = async (/** @type {string} */ role) => {
      const invite = await request(app)
        .post('/api/v1/rbac/invites')
        .set(owner)
        .send({ email: `${role}-${crypto.randomUUID()}@test.dev`, role });
      const accepted = await request(app)
        .post('/api/v1/auth/accept-invite')
        .send({ token: invite.body.data.inviteToken, name: role, password: 'StrongPassword123!' });
      return { Authorization: `Bearer ${accepted.body.data.accessToken}` };
    };
    for (const role of ['procurement_manager', 'inventory_manager']) {
      const auth = await member(role);
      const read = await request(app).get('/api/v1/procurement/reorder-settings').set(auth);
      expect(read.status).toBe(200);
      expect(read.body.data).toEqual({ serviceLevel: 0.95, reviewPeriodDays: 7 });
      const write = await request(app)
        .patch('/api/v1/procurement/reorder-settings')
        .set(auth)
        .send({ serviceLevel: 0.9 });
      expect(write.status).toBe(403);
    }
    expect(
      (
        await request(app)
          .patch('/api/v1/procurement/reorder-settings')
          .set(owner)
          .send({ serviceLevel: 0.9 })
      ).status
    ).toBe(200);
  });
});

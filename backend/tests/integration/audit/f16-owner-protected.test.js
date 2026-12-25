// Purpose: J5 / audit-1 F16. An owner's role and status cannot be changed through the API, not even by another owner: a co-owner cannot demote or deactivate the founding owner. Owners can still invite owners and manage every other role.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { User } from '../../../src/modules/auth/model.js';

describe('owners are protected from other owners (F16)', () => {
  it('a co-owner cannot demote or deactivate the founding owner', async () => {
    const app = createApp({ config: loadConfig(process.env) });
    const email = `f16-${crypto.randomUUID()}@test.dev`;
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({ orgName: 'F16', name: 'Founder', email, password: 'StrongPassword123!' });
    const founder = { token: reg.body.data.accessToken, id: reg.body.data.user.id };
    const invite = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${founder.token}`)
      .send({ email: `co-${email}`, role: 'owner' });
    expect(invite.status).toBe(201);
    const accepted = await request(app).post('/api/v1/auth/accept-invite').send({
      token: invite.body.data.inviteToken,
      name: 'Co Owner',
      password: 'StrongPassword123!',
    });
    const coOwner = `Bearer ${accepted.body.data.accessToken}`;

    const demote = await request(app)
      .patch(`/api/v1/rbac/users/${founder.id}/role`)
      .set('Authorization', coOwner)
      .send({ role: 'analyst' });
    expect(demote.status).toBe(403);
    const deactivate = await request(app)
      .patch(`/api/v1/rbac/users/${founder.id}/status`)
      .set('Authorization', coOwner)
      .send({ isActive: false });
    expect(deactivate.status).toBe(403);

    const after = await User.findById(founder.id).lean();
    expect(after).toMatchObject({ role: 'owner', isActive: true });
  });
});

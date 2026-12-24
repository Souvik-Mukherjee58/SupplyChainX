// Purpose: Audit A6. Predicting a shipment delay writes a prediction log, the shipment's latest prediction, an audit row and possibly critical alerts, so it needs shipments:update; a read-only role is refused and nothing is written.
import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { PredictionLog } from '../../../src/modules/anomalies/model.js';

describe('predict-delay needs shipments:update (A6)', () => {
  it('an analyst (read-only on shipments) is refused and nothing is written', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: `A6 ${crypto.randomUUID()}`,
        name: 'Owner',
        email: `a6-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const owner = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const invite = await request(app)
      .post('/api/v1/rbac/invites')
      .set(owner)
      .send({ email: `an-${crypto.randomUUID()}@test.dev`, role: 'analyst' });
    const analyst = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: invite.body.data.inviteToken, name: 'An', password: 'StrongPassword123!' });
    const id = new (await import('mongoose')).default.Types.ObjectId();
    const res = await request(app)
      .post(`/api/v1/shipments/${id}/predict-delay`)
      .set({ Authorization: `Bearer ${analyst.body.data.accessToken}` })
      .send({ weatherRiskScore: 1 });
    expect(res.status).toBe(403);
    expect(await PredictionLog.countDocuments({ orgId: reg.body.data.user.orgId })).toBe(0);
  });
});

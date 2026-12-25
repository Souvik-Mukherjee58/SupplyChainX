// Purpose: J5 / audit-1 F20. An anomaly alert moves OPEN -> ACKNOWLEDGED -> RESOLVED and never back: a second acknowledgement is refused and keeps who acknowledged first, POST /anomalies/:id/resolve sets RESOLVED, and a resolved alert cannot be acknowledged again.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { AnomalyAlert } from '../../../src/modules/anomalies/model.js';

/** @param {any} app @param {string} name */
async function owner(app, name) {
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: name,
      name: 'Owner',
      email: `${name}-${crypto.randomUUID()}@test.dev`,
      password: 'StrongPassword123!',
    });
  return {
    auth: { Authorization: `Bearer ${reg.body.data.accessToken}` },
    orgId: reg.body.data.user.orgId,
    userId: reg.body.data.user.id,
  };
}

describe('anomaly alert lifecycle (F20)', () => {
  it('acknowledges once, resolves, and never moves back', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const a = await owner(app, 'f20a');
    const b = await owner(app, 'f20b');
    const alert = await AnomalyAlert.create({
      orgId: a.orgId,
      movementId: new mongoose.Types.ObjectId(),
      productId: new mongoose.Types.ObjectId(),
      warehouseId: new mongoose.Types.ObjectId(),
      anomalyScore: 4.2,
      severity: 'critical',
      algorithm: 'robust_zscore',
      modelVersion: 'v1',
    });
    const url = (/** @type {string} */ action) => `/api/v1/anomalies/${alert._id}/${action}`;

    const first = await request(app).post(url('acknowledge')).set(a.auth).send({ notes: 'seen' });
    expect(first.status).toBe(200);
    const acknowledgedAt = first.body.data.acknowledgedAt;
    const again = await request(app).post(url('acknowledge')).set(a.auth).send({ notes: 'again' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_STATE');
    const kept = await AnomalyAlert.findById(alert._id).lean();
    expect(kept?.acknowledgedAt?.toISOString()).toBe(acknowledgedAt);
    expect(kept?.notes).toBe('seen');

    expect((await request(app).post(url('resolve')).set(b.auth).send({})).status).toBe(404);
    const resolved = await request(app).post(url('resolve')).set(a.auth).send({ notes: 'fixed' });
    expect(resolved.status).toBe(200);
    expect(resolved.body.data).toMatchObject({ status: 'RESOLVED', resolvedBy: a.userId });
    expect((await request(app).post(url('resolve')).set(a.auth).send({})).status).toBe(409);
    const back = await request(app).post(url('acknowledge')).set(a.auth).send({});
    expect(back.status).toBe(409);
    expect((await AnomalyAlert.findById(alert._id).lean())?.status).toBe('RESOLVED');
  });
});

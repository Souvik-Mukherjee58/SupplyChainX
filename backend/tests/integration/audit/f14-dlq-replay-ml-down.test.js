// Purpose: J5 / audit-1 F14. Replaying a dead-lettered job whose ML call fails answers like the other ML endpoints: 503 ML_SERVICE_UNAVAILABLE (retryable) when ML is unreachable, not an unmapped 500, and the record stays replayable.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { DeadLetterRecord } from '../../../src/queues/models.js';

describe('DLQ replay while ML is down (F14)', () => {
  it('answers 503 ML_SERVICE_UNAVAILABLE and leaves the record pending', async () => {
    const fetchImpl = /** @type {any} */ (
      async () => {
        throw new TypeError('fetch failed');
      }
    );
    const config = loadConfig({
      ...process.env,
      ML_SERVICE_URL: 'http://ml.test',
      ML_INTERNAL_TOKEN: 'internal-token',
    });
    const app = createApp({ config, fetchImpl });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'F14',
        name: 'Owner',
        email: `f14-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const orgId = reg.body.data.user.orgId;
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({
        code: 'WH-F14',
        name: 'Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 100,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set(auth)
      .send({ sku: 'SKU-F14', name: 'Part', category: 'parts', unitCostPaise: 100 });
    const mv = await request(app).post('/api/v1/inventory/movements').set(auth).send({
      type: 'receipt',
      warehouseId: wh.body.data._id,
      productId: prod.body.data._id,
      quantity: 5,
      unitCostPaise: 100,
    });
    expect(mv.status).toBe(201);
    const movementId = mv.body.data.movement?._id ?? mv.body.data._id;
    const record = await DeadLetterRecord.create({
      orgId: new mongoose.Types.ObjectId(String(orgId)),
      queueName: 'supplychainx-workflows',
      jobName: 'inventory.anomaly_check',
      jobId: 'f14-1',
      idempotencyKey: `f14-${crypto.randomUUID()}`,
      payload: {
        payload: {
          orgId,
          productId: prod.body.data._id,
          warehouseId: wh.body.data._id,
          movementId,
          sku: 'SKU-F14',
        },
      },
      attemptsMade: 3,
      errorMessage: 'ML outage',
    });

    const res = await request(app).post(`/api/v1/dlq/${record._id}/replay`).set(auth);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('ML_SERVICE_UNAVAILABLE');
    const after = await DeadLetterRecord.findById(record._id).lean();
    expect(after?.status ?? 'pending').not.toBe('replayed');
  });
});

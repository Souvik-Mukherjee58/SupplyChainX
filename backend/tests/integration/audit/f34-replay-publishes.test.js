// Purpose: J5 / audit-1 F34. Work replayed from the DLQ that creates a notification (an auto-reorder draft) publishes it on the real-time channel after the replay commits, as the worker does, so users see the alert live.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { createDlqService } from '../../../src/modules/dlq/service.js';
import { DeadLetterRecord } from '../../../src/queues/models.js';

describe('a DLQ replay publishes the notification it creates (F34)', () => {
  it('publishes the reorder notification once the replay has committed', async () => {
    const mlDown = /** @type {any} */ (
      async () => {
        throw new TypeError('fetch failed');
      }
    );
    const config = loadConfig(process.env);
    const app = createApp({ config, fetchImpl: mlDown });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'F34',
        name: 'Owner',
        email: `f34-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const orgId = reg.body.data.user.orgId;
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({
        code: 'WH-F34',
        name: 'Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 100,
      });
    const prod = await request(app).post('/api/v1/products').set(auth).send({
      sku: 'SKU-F34',
      name: 'Part',
      category: 'parts',
      unitCostPaise: 100,
      reorderPoint: 10,
    });
    const record = await DeadLetterRecord.create({
      orgId: new mongoose.Types.ObjectId(String(orgId)),
      queueName: 'supplychainx-workflows',
      jobName: 'inventory.low_stock',
      jobId: 'f34-1',
      idempotencyKey: `f34-${crypto.randomUUID()}`,
      payload: {
        payload: {
          orgId,
          productId: prod.body.data._id,
          warehouseId: wh.body.data._id,
          balanceAfter: 2,
        },
      },
      attemptsMade: 3,
      errorMessage: 'ML outage',
    });
    /** @type {any[]} */
    const published = [];
    const redisPublisher = {
      status: 'ready',
      async publish(/** @type {string} */ _channel, /** @type {string} */ raw) {
        published.push(JSON.parse(raw));
        return 1;
      },
    };
    const service = createDlqService(config, {
      fetchImpl: mlDown,
      redisPublisher: /** @type {any} */ (redisPublisher),
    });

    const result = await service.replay({
      orgId,
      id: String(record._id),
      actorUserId: reg.body.data.user.id,
      actorRole: 'owner',
    });
    expect(result).toBeTruthy();
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ orgId: String(orgId), eventName: 'notification:created' });
    expect(published[0].payload.type).toBe('low_stock_reorder');
  });
});

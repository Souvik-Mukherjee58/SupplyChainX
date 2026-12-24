// Purpose: J3 (overnight-1 gap: "DLQ replay making its ML call outside the transaction has no dedicated test"). Replaying a dead-lettered low-stock job calls the ML service before its transaction starts, never inside it, so a slow or retried ML call cannot hold or repeat the transaction.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { DeadLetterRecord } from '../../src/queues/models.js';
import { queueRepository } from '../../src/queues/repository.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DLQ replay and the ML call (overnight-1 gap)', () => {
  it('the ML forecast is fetched before the replay transaction begins', async () => {
    /** @type {string[]} */
    const events = [];
    const fetchImpl = /** @type {any} */ (
      async (/** @type {string} */ url) => {
        events.push(url.endsWith('/forecast') ? 'ml' : `other:${url}`);
        return new Response(
          JSON.stringify({
            sku: 'SKU-RX',
            horizonDays: 14,
            granularity: 'weekly',
            modelName: 'demand_forecast',
            modelVersion: 'v1',
            algorithm: 'xgboost',
            isBaseline: false,
            metrics: {},
            totalPredictedQty: 30,
            forecast: [],
            featureContributions: [],
            status: 'ok',
            historyWeeks: 10,
            method: 'model',
            stratum: 'medium',
            leadTimeDemand: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    );
    // The replay transaction's first statement deletes the job's ledger row.
    const original = queueRepository.deleteProcessedJobByKey.bind(queueRepository);
    vi.spyOn(queueRepository, 'deleteProcessedJobByKey').mockImplementation(
      async (key, session) => {
        events.push(session ? 'transaction' : 'no-session');
        return original(key, session);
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
        orgName: 'RX',
        name: 'Owner',
        email: `rx-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const orgId = reg.body.data.user.orgId;
    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set(auth)
      .send({
        code: 'WH-RX',
        name: 'Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 100,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set(auth)
      .send({
        sku: 'SKU-RX',
        name: 'Part',
        category: 'parts',
        unitCostPaise: 100,
        reorderPoint: 10,
      });
    const record = await DeadLetterRecord.create({
      orgId: new mongoose.Types.ObjectId(String(orgId)),
      queueName: 'supplychainx-workflows',
      jobName: 'inventory.low_stock',
      jobId: 'rx-1',
      idempotencyKey: `rx-${crypto.randomUUID()}`,
      payload: {
        payload: {
          orgId,
          productId: prod.body.data._id,
          warehouseId: wh.body.data._id,
          balanceAfter: 3,
        },
      },
      attemptsMade: 3,
      errorMessage: 'ML outage',
    });

    const res = await request(app).post(`/api/v1/dlq/${record._id}/replay`).set(auth);
    expect(res.status).toBe(200);
    expect(events).toEqual(['ml', 'transaction']);
  });
});

// Purpose: J5 / audit-1 F28. The idempotency ledger, the outbox and the forecast log stop growing forever: a processed job expires once nothing is left to do for it (never while its after-commit step is pending), completed outbox events expire, and repeating the same interactive forecast does not log it again.
import crypto from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { PredictionLog } from '../../../src/modules/anomalies/model.js';
import { OutboxEvent, ProcessedJob } from '../../../src/queues/models.js';
import { queueRepository } from '../../../src/queues/repository.js';

beforeAll(async () => {
  await ProcessedJob.syncIndexes();
  await OutboxEvent.syncIndexes();
});

const DAY_S = 86400;

describe('bounded growth (F28)', () => {
  it('a processed job expires only once its after-commit step is done', async () => {
    const ttl = (await ProcessedJob.collection.indexes()).find((i) => i.key['expiresAt'] === 1);
    expect(ttl?.expireAfterSeconds).toBe(0);

    const done = await queueRepository.createProcessedJob({
      queueName: 'q',
      jobId: 'j1',
      idempotencyKey: `f28-${crypto.randomUUID()}`,
    });
    expect(done.expiresAt).toBeInstanceOf(Date);

    const key = `f28-${crypto.randomUUID()}`;
    const pending = await queueRepository.createProcessedJob({
      queueName: 'q',
      jobId: 'j2',
      idempotencyKey: key,
      postCommit: 'PENDING',
    });
    expect(pending.expiresAt ?? null).toBeNull();
    await queueRepository.markPostCommitDone({ idempotencyKey: key, orgId: null });
    expect((await ProcessedJob.findOne({ idempotencyKey: key }).lean())?.expiresAt).toBeInstanceOf(
      Date
    );
  });

  it('completed outbox events expire; others never do', async () => {
    const ttl = (await OutboxEvent.collection.indexes()).find(
      (i) => i.expireAfterSeconds !== undefined
    );
    expect(ttl?.partialFilterExpression).toEqual({ status: 'COMPLETED' });
    expect(ttl?.expireAfterSeconds).toBeGreaterThanOrEqual(7 * DAY_S);
  });

  it('the same interactive forecast asked twice in a day is logged once', async () => {
    const fetchImpl = /** @type {any} */ (
      async () =>
        new Response(
          JSON.stringify({
            sku: 'SKU-F28',
            horizonDays: 14,
            granularity: 'weekly',
            modelName: 'demand_forecast',
            modelVersion: 'v1',
            algorithm: 'xgboost',
            isBaseline: false,
            metrics: {},
            totalPredictedQty: 5,
            forecast: [{ date: '2026-12-28', predictedQty: 5, lowerBound: 3, upperBound: 7 }],
            featureContributions: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
    );
    const app = createApp({ config: loadConfig(process.env), fetchImpl });
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'F28',
        name: 'Owner',
        email: `f28-${crypto.randomUUID()}@test.dev`,
        password: 'StrongPassword123!',
      });
    const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
    const prod = await request(app)
      .post('/api/v1/products')
      .set(auth)
      .send({ sku: 'SKU-F28', name: 'Part', category: 'parts', unitCostPaise: 100 });
    const ask = () =>
      request(app)
        .post('/api/v1/forecast/demand')
        .set(auth)
        .send({ productId: prod.body.data._id, horizonDays: 14 });
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(200);
    expect(
      await PredictionLog.countDocuments({
        orgId: reg.body.data.user.orgId,
        modelName: 'demand_forecast',
      })
    ).toBe(1);
  });
});

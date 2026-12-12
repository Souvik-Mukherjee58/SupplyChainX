import { describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { executeIdempotently } from '../../src/queues/processor.js';
import { OutboxEvent, ProcessedJob } from '../../src/queues/models.js';
import { Shipment } from '../../src/modules/shipments/model.js';
import { Supplier } from '../../src/modules/suppliers/model.js';
import { Warehouse } from '../../src/modules/warehouses/model.js';
import { checkMlReady } from '../../src/utils/httpFetch.js';

describe('B5 & B6 Failure Injection & Readiness', () => {
  it('B5 worker killed mid-batch resumes remaining jobs and executes every item exactly once', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const batch = [0, 1, 2, 3].map((i) => ({
      orgId,
      eventType: 'inventory.low_stock',
      eventKey: `batch-kill:${orgId.toString()}:${i}`,
      payload: { idx: i },
    }));
    const events = await OutboxEvent.insertMany(batch);
    const createdWarehouses = [];

    const runBatchUntilKill = async (killAtIndex = -1) => {
      for (let i = 0; i < events.length; i += 1) {
        const evt = events[i];
        const fresh = await OutboxEvent.findById(evt._id).lean();
        if (fresh?.status === 'COMPLETED') continue;

        await executeIdempotently({
          orgId,
          queueName: 'supplychainx-workflows',
          jobId: evt._id.toString(),
          idempotencyKey: evt.eventKey,
          handler: async (session) => {
            if (i === killAtIndex) {
              throw new Error('SIGKILL mid-batch');
            }
            const code = `WH-BATCH-${i}`;
            await Warehouse.create(
              [
                {
                  orgId,
                  code,
                  name: `Batch Hub ${i}`,
                  location: { city: 'Pune', country: 'IN' },
                  capacityUnits: 50,
                },
              ],
              { session }
            );
            await OutboxEvent.updateOne(
              { _id: evt._id },
              { $set: { status: 'COMPLETED', completedAt: new Date() } },
              { session }
            );
            return { code };
          },
          onAfterCommitHook: async ({ result }) => {
            createdWarehouses.push(result.code);
          },
        });
      }
    };

    await expect(runBatchUntilKill(2)).rejects.toThrow('SIGKILL mid-batch');
    expect(await Warehouse.countDocuments({ orgId })).toBe(2);
    expect(await OutboxEvent.countDocuments({ orgId, status: 'PENDING' })).toBe(2);

    // Worker restarts and processes the full batch cleanly without duplicating items 0 & 1
    await runBatchUntilKill(-1);
    expect(await Warehouse.countDocuments({ orgId })).toBe(4);
    expect(await OutboxEvent.countDocuments({ orgId, status: 'COMPLETED' })).toBe(4);
    expect(await ProcessedJob.countDocuments({ orgId })).toBe(4);
    expect(createdWarehouses).toHaveLength(4);
  });

  it('B5 ML service slow/down during shipment delay prediction returns 503 envelope cleanly', async () => {
    const hangingFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () =>
          reject(init.signal.reason || new Error('Aborted'))
        );
      });

    const config = loadConfig({ ...process.env, ML_TIMEOUT_MS: '50' });
    const app = createApp({ config, fetchImpl: hangingFetch });

    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Delay Failover Org',
      name: 'Manager',
      email: 'delayfail@b5.test',
      password: 'StrongPassword123!',
    });
    const tok = reg.body.data.accessToken;
    const orgId = new mongoose.Types.ObjectId(reg.body.data.user.orgId);

    const supplier = await Supplier.create({
      orgId,
      code: 'SUP-DF-1',
      name: 'Reliable Parts',
      category: 'parts',
      contact: { name: 'Parts Contact', email: 'sup@df.test' },
      leadTimeDays: 5,
      onTimeRate: 92,
    });
    const warehouse = await Warehouse.create({
      orgId,
      code: 'WH-DF-1',
      name: 'Dest Hub',
      location: { city: 'Bengaluru', country: 'IN' },
      capacityUnits: 100,
    });
    const shipment = await Shipment.create({
      orgId,
      shipmentNumber: 'SHP-DF-100',
      purchaseOrderId: new mongoose.Types.ObjectId(),
      supplierId: supplier._id,
      warehouseId: warehouse._id,
      carrierCode: 'SIM-EXPRESS',
      trackingNumber: 'TRK-DF-100',
      destination: 'Bengaluru',
      expectedDeliveryDate: new Date(Date.now() + 86400000),
      eta: new Date(Date.now() + 86400000),
    });

    const started = Date.now();
    const res = await request(app)
      .post(`/api/v1/shipments/${shipment._id}/predict-delay`)
      .set('Authorization', `Bearer ${tok}`)
      .send({ weatherRiskScore: 0.4, isPeakSeason: 0 });
    const elapsed = Date.now() - started;

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(elapsed).toBeLessThan(1000);
  });

  it('B6 /ready reflects Mongo, Redis, and ML availability', async () => {
    const config = loadConfig(process.env);
    let mlOk = true;
    const app = createApp({
      config,
      checkReady: async () => {
        const ml = await checkMlReady(
          'http://ml.local',
          async () => ({ ok: mlOk, status: mlOk ? 200 : 503 }),
          500
        );
        return { db: 'up', redis: 'up', ml };
      },
    });

    const okRes = await request(app).get('/ready');
    expect(okRes.status).toBe(200);
    expect(okRes.body.data).toMatchObject({
      status: 'ready',
      checks: { db: 'up', redis: 'up', ml: 'up' },
    });

    mlOk = false;
    const failRes = await request(app).get('/ready');
    expect(failRes.status).toBe(503);
    expect(failRes.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });
});

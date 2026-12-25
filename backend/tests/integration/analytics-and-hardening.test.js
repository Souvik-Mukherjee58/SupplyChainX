import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { InventoryBalance, StockMovement } from '../../src/modules/inventory/model.js';
import { PurchaseOrder } from '../../src/modules/procurement/model.js';
import { Shipment } from '../../src/modules/shipments/model.js';
import { PredictionLog } from '../../src/modules/anomalies/model.js';

function collectStages(planNode, out = []) {
  if (!planNode || typeof planNode !== 'object') return out;
  if (planNode.stage) out.push(planNode.stage);
  if (planNode.inputStage) collectStages(planNode.inputStage, out);
  if (Array.isArray(planNode.inputStages)) {
    for (const child of planNode.inputStages) collectStages(child, out);
  }
  return out;
}

describe('Analytics Filters, IXSCAN Indexes, CSV Export & Hardening (2.6 & 2.7)', () => {
  const tmpUploadDir = path.join(os.tmpdir(), `supplychainx-uploads-${Date.now()}`);

  afterAll(async () => {
    await fs.rm(tmpUploadDir, { recursive: true, force: true });
  });

  it('computes real KPIs, exports CSV, validates filters strictly, and uses IXSCAN on all filter indexes', async () => {
    const config = loadConfig({ ...process.env, UPLOAD_DIR: tmpUploadDir });
    const mockFetch = async (url) => {
      if (url.endsWith('/forecast')) {
        return {
          ok: true,
          json: async () => ({
            totalPredictedQty: 20,
            algorithm: 'xgboost',
            modelVersion: 'v1-analytics',
            featureContributions: [],
            metrics: { wape: 0.44 },
          }),
        };
      }
      return { ok: false, status: 404 };
    };

    const app = createApp({ config, fetchImpl: mockFetch });
    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Analytics Org',
      name: 'Ops Chief',
      email: 'analytics@test.dev',
      password: 'Password123!',
    });
    const token = reg.body.data.accessToken;
    const orgId = reg.body.data.user.orgId;

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'WH-ANL',
        name: 'Analytics Hub',
        location: { city: 'Mumbai', country: 'IN' },
        capacityUnits: 500,
      });

    const sup = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'SUP-ANL',
        name: 'Reliable Supplier',
        category: 'parts',
        contact: { name: 'Dev', email: 'dev@sup.test' },
        leadTimeDays: 5,
      });

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sku: 'SKU-ANL-1',
        name: 'Bearing Kit',
        category: 'parts',
        unitCostPaise: 2000,
        reorderPoint: 5,
        safetyStock: 2,
      });

    const warehouseId = wh.body.data._id;
    const supplierId = sup.body.data._id;
    const productId = prod.body.data._id;

    // Forecast logged before movement
    const fcRes = await request(app)
      .post('/api/v1/forecast/demand')
      .set('Authorization', `Bearer ${token}`)
      .send({ productId, warehouseId, horizonDays: 14 });
    expect(fcRes.status).toBe(200);

    // Receive 50 -> Issue 10
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'receipt', warehouseId, productId, quantity: 50, unitCostPaise: 2000 });
    await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'issue', warehouseId, productId, quantity: 10 });

    // Unknown filter param -> 400
    const badFilter = await request(app)
      .get('/api/v1/analytics/overview?unknownFilter=1')
      .set('Authorization', `Bearer ${token}`);
    expect(badFilter.status).toBe(400);

    const overview = await request(app)
      .get(`/api/v1/analytics/overview?warehouseId=${warehouseId}&productId=${productId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(overview.status).toBe(200);
    const { kpis, totals } = overview.body.data;
    expect(totals.cogsPaise).toBe(20000); // 10 * 2000
    expect(totals.totalInventoryValuePaise).toBe(80000); // 40 * 2000
    expect(kpis.inventoryTurnover).toBeCloseTo(0.25, 4);
    expect(totals.evaluatedForecastCount).toBe(1);
    expect(totals.forecastActualSum).toBe(10);
    expect(kpis.forecastAccuracyRate).toBe(0); // predicted 20 vs actual 10 => WAPE 1.0 => accuracy 0

    // CSV export
    const csvRes = await request(app)
      .get('/api/v1/analytics/export')
      .set('Authorization', `Bearer ${token}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('metric,value,category');
    expect(csvRes.text).toContain('inventoryTurnover,0.25,kpi');

    // MongoDB IXSCAN explain() verification for every filter index
    const plans = await Promise.all([
      StockMovement.find({ orgId, warehouseId, productId })
        .sort({ createdAt: -1 })
        .explain('executionStats'),
      PurchaseOrder.find({ orgId, supplierId }).sort({ createdAt: -1 }).explain('executionStats'),
      Shipment.find({ orgId, supplierId, delayed: false })
        .sort({ createdAt: -1 })
        .explain('executionStats'),
      PredictionLog.find({ orgId, modelName: 'demand_forecast' })
        .sort({ createdAt: -1 })
        .explain('executionStats'),
    ]);

    for (const exp of plans) {
      const stages = collectStages(exp.queryPlanner?.winningPlan);
      expect(stages).toContain('IXSCAN');
      expect(stages).not.toContain('COLLSCAN');
    }
  });

  it('enforces Idempotency-Key replay protection and conflict detection on stock/money POST endpoints', async () => {
    const config = loadConfig({ ...process.env, UPLOAD_DIR: tmpUploadDir });
    const app = createApp({ config });

    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Idem Org',
      name: 'Ops',
      email: 'idem@test.dev',
      password: 'Password123!',
    });
    const token = reg.body.data.accessToken;

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'WH-IDK',
        name: 'Idem WH',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 500,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sku: 'SKU-IDK-1',
        name: 'Relay Switch',
        category: 'electronics',
        unitCostPaise: 1000,
        reorderPoint: 5,
        safetyStock: 2,
      });

    const key = 'idem-move-key-0001';
    const payload = {
      type: 'receipt',
      warehouseId: wh.body.data._id,
      productId: prod.body.data._id,
      quantity: 25,
    };

    const first = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send(payload);
    expect(first.status).toBe(201);
    expect(first.body.data.balance.quantity).toBe(25);

    // Identical replay returns cached 201 and does NOT double-credit stock
    const replay = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send(payload);
    expect(replay.status).toBe(201);
    expect(replay.headers['x-idempotency-replayed']).toBe('true');
    expect(replay.body.data.balance.quantity).toBe(25);

    const bal = await InventoryBalance.findOne({
      productId: prod.body.data._id,
      warehouseId: wh.body.data._id,
    }).lean();
    expect(bal.quantity).toBe(25);

    // Reusing same key with different body returns 422
    const conflict = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({ ...payload, quantity: 99 });
    expect(conflict.status).toBe(422);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_KEY_CONFLICT');
  });

  it('enforces per-user and per-IP rate limiting with 429 RATE_LIMITED', async () => {
    const config = loadConfig({ ...process.env, UPLOAD_DIR: tmpUploadDir });
    const app = createApp({
      config,
      apiRateLimitPerIp: 10,
      apiRateLimitPerUser: 3,
      apiRateLimitWindowSeconds: 60,
    });

    const reg = await request(app).post('/api/v1/auth/register').send({
      orgName: 'RateLimit Org',
      name: 'User',
      email: 'rl@test.dev',
      password: 'Password123!',
    });
    const token = reg.body.data.accessToken;

    for (let i = 0; i < 3; i += 1) {
      const ok = await request(app)
        .get('/api/v1/warehouses')
        .set('Authorization', `Bearer ${token}`);
      expect(ok.status).toBe(200);
    }

    const blocked = await request(app)
      .get('/api/v1/warehouses')
      .set('Authorization', `Bearer ${token}`);
    expect(blocked.status).toBe(429);
    // F15 (J5): every 429 carries RATE_LIMITED; RATE_LIMIT_EXCEEDED is gone.
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });

  it('validates supplier file uploads (PDF/PNG/JPEG magic bytes, 2MB cap, sanitized name, cross-org 404) and allows download', async () => {
    const config = loadConfig({ ...process.env, UPLOAD_DIR: tmpUploadDir });
    const app = createApp({ config });

    const regA = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Upload Org A',
      name: 'Ops A',
      email: 'upA@test.dev',
      password: 'Password123!',
    });
    const tokenA = regA.body.data.accessToken;

    const regB = await request(app).post('/api/v1/auth/register').send({
      orgName: 'Upload Org B',
      name: 'Ops B',
      email: 'upB@test.dev',
      password: 'Password123!',
    });
    const tokenB = regB.body.data.accessToken;

    const sup = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        code: 'SUP-DOC',
        name: 'Doc Supplier',
        category: 'raw',
        contact: { name: 'Leo', email: 'leo@doc.test' },
        leadTimeDays: 5,
      });
    const supId = sup.body.data._id;

    // 1. Disallowed MIME type -> 415
    const badMime = await request(app)
      .post(`/api/v1/suppliers/${supId}/documents`)
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', Buffer.from('console.log(1);'), {
        filename: 'script.js',
        contentType: 'application/javascript',
      });
    expect(badMime.status).toBe(415);

    // 2. Spoofed magic bytes claiming application/pdf -> 400
    const badMagic = await request(app)
      .post(`/api/v1/suppliers/${supId}/documents`)
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', Buffer.from('MZ-not-a-real-pdf'), {
        filename: 'fake.pdf',
        contentType: 'application/pdf',
      });
    expect(badMagic.status).toBe(400);
    expect(badMagic.body.error.code).toBe('INVALID_FILE_SIGNATURE');

    // 3. Oversized > 2MB -> 413
    const bigPdf = Buffer.concat([
      Buffer.from('%PDF-1.4\n'),
      Buffer.alloc(2 * 1024 * 1024 + 50, 65),
    ]);
    const tooLarge = await request(app)
      .post(`/api/v1/suppliers/${supId}/documents`)
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', bigPdf, {
        filename: 'huge.pdf',
        contentType: 'application/pdf',
      });
    expect(tooLarge.status).toBe(413);

    // 4. Valid PDF with path-traversal filename sanitized & persisted
    const validPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\n%%EOF\n');
    const uploaded = await request(app)
      .post(`/api/v1/suppliers/${supId}/documents`)
      .set('Authorization', `Bearer ${tokenA}`)
      .field('docType', 'iso_cert')
      .attach('file', validPdf, {
        filename: '../../iso-9001 certificate.pdf',
        contentType: 'application/pdf',
      });

    expect(uploaded.status).toBe(201);
    const doc = uploaded.body.data.document;
    expect(doc.name).toBe('iso-9001_certificate.pdf');
    expect(doc.mimeType).toBe('application/pdf');
    expect(doc.sizeBytes).toBe(validPdf.length);

    // Cross-org download -> 404
    const crossDl = await request(app)
      .get(`/api/v1/suppliers/${supId}/documents/${doc._id}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(crossDl.status).toBe(404);

    // Org A download succeeds with identical bytes
    const dl = await request(app)
      .get(`/api/v1/suppliers/${supId}/documents/${doc._id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(dl.status).toBe(200);
    expect(Buffer.compare(dl.body, validPdf)).toBe(0);
  });
});

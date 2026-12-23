// Purpose: Exercise service-level guards (404s, optimistic-lock conflicts, cache hits) that HTTP flows rarely reach.
import mongoose from 'mongoose';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { anomalyRepository } from '../../src/modules/anomalies/repository.js';
import { anomalyService } from '../../src/modules/anomalies/service.js';
import { createAuthService } from '../../src/modules/auth/service.js';
import { dashboardService } from '../../src/modules/dashboard/service.js';
import { inventoryService } from '../../src/modules/inventory/service.js';
import { Warehouse } from '../../src/modules/warehouses/model.js';
import { procurementRepository } from '../../src/modules/procurement/repository.js';
import { purchaseOrderService } from '../../src/modules/procurement/purchaseOrderService.js';
import { requisitionService } from '../../src/modules/procurement/requisitionService.js';
import { productService } from '../../src/modules/products/service.js';
import { createRbacService } from '../../src/modules/rbac/service.js';
import { shipmentService } from '../../src/modules/shipments/service.js';
import { supplierRepository } from '../../src/modules/suppliers/repository.js';
import { supplierService } from '../../src/modules/suppliers/service.js';
import { warehouseService } from '../../src/modules/warehouses/service.js';

/** @type {ReturnType<typeof loadConfig>} */
let config;
beforeAll(() => {
  // tests/setup.js sets the env in its own beforeAll, so config cannot be read at import time.
  config = loadConfig(process.env);
});
const missingId = () => new mongoose.Types.ObjectId().toString();
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

async function setupOrg(suffix) {
  const app = createApp({ config });
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({
      orgName: `Guard Org ${suffix}`,
      name: `Owner ${suffix}`,
      email: `guard-${suffix}@test.local`,
      password: 'StrongPassword123!',
    });
  const auth = { Authorization: `Bearer ${reg.body.data.accessToken}` };
  const actor = {
    orgId: reg.body.data.user.orgId,
    actorUserId: reg.body.data.user.id,
    actorRole: /** @type {const} */ ('owner'),
    requestId: null,
  };
  return { app, auth, actor };
}

async function createDraftRequisition(app, auth) {
  const wh = await request(app)
    .post('/api/v1/warehouses')
    .set(auth)
    .send({ code: 'GRD-1', name: 'Guard Hub', location: { city: 'Pune' }, capacityUnits: 10 });
  const prod = await request(app).post('/api/v1/products').set(auth).send({
    sku: 'SKU-GRD-1',
    name: 'Guard Part',
    category: 'test',
    unitCostPaise: 100,
  });
  const reqn = await request(app)
    .post('/api/v1/procurement/requisitions')
    .set(auth)
    .send({
      warehouseId: wh.body.data._id,
      items: [{ productId: prod.body.data._id, quantity: 2, unitCostPaise: 100 }],
    });
  return { requisition: reqn.body.data, warehouseId: wh.body.data._id };
}

describe('service guards', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('getById on products, warehouses, shipments and anomalies returns NOT_FOUND for an unknown id', async () => {
    const { actor } = await setupOrg('notfound');
    const orgId = actor.orgId;
    const notFound = expect.objectContaining({ statusCode: 404, code: 'NOT_FOUND' });
    await expect(productService.getById({ orgId, id: missingId() })).rejects.toEqual(notFound);
    await expect(warehouseService.getById({ orgId, id: missingId() })).rejects.toEqual(notFound);
    await expect(shipmentService.getById({ orgId, id: missingId() })).rejects.toEqual(notFound);
    await expect(anomalyService.getAlertById({ orgId, id: missingId() })).rejects.toEqual(notFound);
  });

  it('acknowledgeAlert reports NOT_FOUND when the alert vanishes between read and update', async () => {
    const { actor } = await setupOrg('ack');
    vi.spyOn(anomalyRepository, 'findAlertByIdAndOrg').mockResolvedValueOnce(
      /** @type {any} */ ({ _id: missingId(), status: 'OPEN' })
    );
    vi.spyOn(anomalyRepository, 'acknowledgeByIdAndOrg').mockResolvedValueOnce(null);
    await expect(
      anomalyService.acknowledgeAlert({ ...actor, id: missingId(), notes: 'x' })
    ).rejects.toMatchObject({ statusCode: 404, message: 'Anomaly alert not found' });
  });

  it('supplier documents: unknown supplier, unknown document, and supplier deleted mid-upload', async () => {
    const { app, auth, actor } = await setupOrg('docs');
    const supplier = (
      await request(app)
        .post('/api/v1/suppliers')
        .set(auth)
        .send({
          code: 'SUP-GRD',
          name: 'Guard Supplies',
          category: 'test',
          contact: { name: 'Ana', email: 'ana@guard.test' },
          leadTimeDays: 5,
        })
    ).body.data;
    const upload = {
      ...actor,
      buffer: PDF,
      mimeType: 'application/pdf',
      originalName: 'cert.pdf',
      docType: 'certification',
      uploadDir: config.UPLOAD_DIR,
    };

    await expect(
      supplierService.uploadDocument({ ...upload, id: missingId() })
    ).rejects.toMatchObject({
      statusCode: 404,
      message: 'Supplier not found',
    });
    await expect(
      supplierService.downloadDocument({ orgId: actor.orgId, id: supplier._id, docId: missingId() })
    ).rejects.toMatchObject({ statusCode: 404, message: 'Supplier document not found' });

    vi.spyOn(supplierRepository, 'pushDocument').mockResolvedValueOnce(null);
    await expect(
      supplierService.uploadDocument({ ...upload, id: supplier._id })
    ).rejects.toMatchObject({
      statusCode: 404,
      message: 'Supplier not found',
    });
  });

  it('auth: logout without a refresh token is a no-op and getMe for an unknown user is NOT_FOUND', async () => {
    const { actor } = await setupOrg('auth');
    const auth = createAuthService(config);
    await expect(auth.logout({ rawRefreshToken: undefined })).resolves.toBeUndefined();
    await expect(auth.getMe({ userId: missingId(), orgId: actor.orgId })).rejects.toMatchObject({
      statusCode: 404,
      message: 'User not found',
    });
  });

  it('dashboard returns the cached summary without aggregating when Redis has it', async () => {
    const cached = { kpis: { cached: true } };
    const redisClient = {
      status: 'ready',
      hget: vi.fn().mockResolvedValue(JSON.stringify(cached)),
    };
    const result = await dashboardService.getSummary({
      orgId: missingId(),
      months: 6,
      redisClient: /** @type {any} */ (redisClient),
    });
    expect(result).toEqual(cached);
    expect(redisClient.hget).toHaveBeenCalledTimes(1);
  });

  it('inventory balances skip rows whose warehouse no longer exists', async () => {
    const { app, auth, actor } = await setupOrg('orphan');
    const { warehouseId } = await createDraftRequisition(app, auth);
    const product = (await request(app).get('/api/v1/products').set(auth)).body.data[0];
    const moved = await request(app).post('/api/v1/inventory/movements').set(auth).send({
      type: 'receipt',
      productId: product._id,
      warehouseId,
      quantity: 3,
      unitCostPaise: 100,
    });
    expect(moved.status).toBe(201);
    expect(
      (await inventoryService.listBalances({ orgId: actor.orgId, page: 1, limit: 20 })).items
    ).toHaveLength(1);

    await Warehouse.deleteOne({ _id: warehouseId });

    const after = await inventoryService.listBalances({ orgId: actor.orgId, page: 1, limit: 20 });
    expect(after.items).toEqual([]);
  });

  it('requisition submit/approve/reject report CONFLICT when the versioned update loses a race', async () => {
    const { app, auth, actor } = await setupOrg('race');
    const { requisition } = await createDraftRequisition(app, auth);
    const conflict = { statusCode: 409, code: 'CONFLICT' };
    const base = { ...actor, id: requisition._id };

    vi.spyOn(procurementRepository, 'updateRequisitionVersioned').mockResolvedValueOnce(null);
    await expect(
      requisitionService.submitRequisition({ ...base, version: requisition.version })
    ).rejects.toMatchObject(conflict);

    const submitted = await requisitionService.submitRequisition({
      ...base,
      version: requisition.version,
    });
    const approver = { ...base, actorUserId: missingId(), version: submitted.version };

    vi.spyOn(procurementRepository, 'updateRequisitionVersioned').mockResolvedValueOnce(null);
    await expect(requisitionService.approveRequisition(approver)).rejects.toMatchObject(conflict);

    vi.spyOn(procurementRepository, 'updateRequisitionVersioned').mockResolvedValueOnce(null);
    await expect(
      requisitionService.rejectRequisition({ ...approver, reason: 'race' })
    ).rejects.toMatchObject(conflict);
  });

  it('closePurchaseOrder reports CONFLICT when the versioned update loses a race', async () => {
    const { actor } = await setupOrg('poclose');
    vi.spyOn(procurementRepository, 'findPurchaseOrderByIdAndOrg').mockResolvedValueOnce(
      /** @type {any} */ ({ _id: missingId(), status: 'RECEIVED', version: 3 })
    );
    vi.spyOn(procurementRepository, 'updatePurchaseOrderVersioned').mockResolvedValueOnce(null);
    await expect(
      purchaseOrderService.closePurchaseOrder({ ...actor, id: missingId(), version: 3 })
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });
  });

  it('rbac exposes the permission matrix and never writes an invite token to stdout', async () => {
    const { actor } = await setupOrg('rbac');
    expect(createRbacService(config).getPermissionsMatrix()).toHaveProperty('owner');

    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const deliver = vi.fn(async () => {});
    for (const NODE_ENV of /** @type {const} */ (['development', 'test', 'production'])) {
      write.mockClear();
      const result = await createRbacService(
        { ...config, NODE_ENV },
        { inviteDelivery: { deliver } }
      ).createInvite({ ...actor, email: `${NODE_ENV}-invite@guard.test`, role: 'analyst' });
      expect(result.inviteUrl).toBe(
        `${config.CORS_ORIGIN}/accept-invite#token=${result.inviteToken}`
      );
      const printed = write.mock.calls.map((call) => String(call[0])).join('');
      expect(printed).not.toContain(result.inviteToken);
    }
    write.mockRestore();
    expect(deliver).toHaveBeenCalledTimes(3);
  });
});

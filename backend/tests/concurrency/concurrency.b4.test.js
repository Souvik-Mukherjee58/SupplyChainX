import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { InventoryBalance } from '../../src/modules/inventory/model.js';
import { PurchaseOrder, Requisition } from '../../src/modules/procurement/model.js';
import { Shipment } from '../../src/modules/shipments/model.js';

describe('B4 Concurrency Correctness (200 stock movements & 50 PO receipts)', () => {
  it('handles 200 concurrent stock movements on the same (product, warehouse) accurately with zero negative stock', async () => {
    const config = loadConfig(process.env);
    const app = createApp({
      config,
      apiRateLimitPerIp: 5000,
      apiRateLimitPerUser: 5000,
      authRateLimitMax: 100,
    });

    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'Conc Stock Org',
        name: 'Conc Owner',
        email: `conc-stock-${Date.now()}@b4.test`,
        password: 'StrongPassword123!',
      });
    const token = reg.body.data.accessToken;
    const orgId = reg.body.data.user.orgId;

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'WH-B4',
        name: 'B4 Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 500000,
      });

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sku: 'SKU-B4-1',
        name: 'Concurrency Bolt',
        category: 'parts',
        unitCostPaise: 100,
        reorderPoint: 10,
      });

    const productId = prod.body.data._id;
    const warehouseId = wh.body.data._id;

    // Seed 500 units so mixed receipts & issues stay >= 0 cleanly
    const seedRes = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'receipt', productId, warehouseId, quantity: 500, unitCostPaise: 100 });
    expect(seedRes.status).toBe(201);

    // 200 concurrent movements: 120 receipts (+5 each = +600) + 80 issues (-3 each = -240)
    const tasks = [];
    for (let i = 0; i < 200; i += 1) {
      const body =
        i % 5 < 3
          ? { type: 'receipt', productId, warehouseId, quantity: 5, unitCostPaise: 100 }
          : { type: 'issue', productId, warehouseId, quantity: 3 };
      tasks.push(
        request(app)
          .post('/api/v1/inventory/movements')
          .set('Authorization', `Bearer ${token}`)
          .send(body)
      );
    }

    const responses = await Promise.all(tasks);
    const created = responses.filter((r) => r.status === 201);
    const failed = responses.filter((r) => r.status !== 201);

    // Every movement committed OR cleanly rejected without 500 corruption; verify exact sum of committed deltas
    expect(failed.every((r) => r.status === 400)).toBe(true);
    const committedSum = created.reduce(
      (acc, r) => acc + Number(r.body.data.movement.quantityDelta),
      0
    );

    const balance = await InventoryBalance.findOne({ orgId, productId, warehouseId }).lean();
    expect(balance.quantity).toBe(500 + committedSum);
    expect(balance.quantity).toBeGreaterThanOrEqual(0);
    // Notice receipts=+600, issues=-240 on starting 500 -> always >= 260, so all 200 commit!
    expect(created).toHaveLength(200);
    expect(balance.quantity).toBe(860);
    expect(balance.totalValuePaise).toBe(86000);
  }, 60000);

  it('handles 50 concurrent goods receipts on one PO with exact received quantity and optimistic locking', async () => {
    const config = loadConfig(process.env);
    const app = createApp({
      config,
      apiRateLimitPerIp: 5000,
      apiRateLimitPerUser: 5000,
      authRateLimitMax: 100,
    });

    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'Conc PO Org',
        name: 'Requester',
        email: `conc-po-${Date.now()}@b4.test`,
        password: 'StrongPassword123!',
      });
    const ownerToken = reg.body.data.accessToken;
    const orgId = reg.body.data.user.orgId;

    const inv = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: `conc-pm-${Date.now()}@b4.test`, role: 'procurement_manager' });
    const pm = await request(app).post('/api/v1/auth/accept-invite').send({
      token: inv.body.data.inviteToken,
      name: 'PM Approver',
      password: 'StrongPassword123!',
    });
    const pmToken = pm.body.data.accessToken;

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        code: 'WH-PO50',
        name: 'PO50 Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 50000,
      });

    const sup = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        code: 'SUP-PO50',
        name: 'PO50 Supplier',
        category: 'parts',
        contact: { name: 'R', email: 'r@po50.test' },
        leadTimeDays: 3,
      });

    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        sku: 'SKU-PO50',
        name: 'PO50 Part',
        category: 'parts',
        unitCostPaise: 250,
        reorderPoint: 10,
      });

    const reqRes = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        warehouseId: wh.body.data._id,
        supplierId: sup.body.data._id,
        submit: true,
        items: [{ productId: prod.body.data._id, quantity: 100 }],
      });
    expect(reqRes.status).toBe(201);
    const appRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/approve`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({ version: 1 });
    expect(appRes.status).toBe(200);
    const poRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqRes.body.data._id}/convert-to-po`)
      .set('Authorization', `Bearer ${pmToken}`)
      .send({
        version: 2,
        supplierId: sup.body.data._id,
        expectedDeliveryDate: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(poRes.status).toBe(201);

    const poId = poRes.body.data._id;

    const receipts = await Promise.all(
      Array.from({ length: 50 }, () =>
        request(app)
          .post(`/api/v1/procurement/purchase-orders/${poId}/receive`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            version: 1,
            items: [{ productId: prod.body.data._id, quantityReceived: 40 }],
          })
      )
    );

    const statuses = receipts.reduce((m, r) => {
      m[r.status] = (m[r.status] || 0) + 1;
      return m;
    }, {});
    expect(statuses).toEqual({ 201: 1, 409: 49 });

    const finalPo = await PurchaseOrder.findById(poId).lean();
    expect(finalPo.items[0].receivedQty).toBe(40);
    expect(finalPo.status).toBe('PARTIALLY_RECEIVED');

    const bal = await InventoryBalance.findOne({
      orgId,
      productId: prod.body.data._id,
      warehouseId: wh.body.data._id,
    }).lean();
    expect(bal.quantity).toBe(40);
  }, 60000);

  it('prevents lost updates across requisition approve/reject/convert-to-po and PO close races', async () => {
    const config = loadConfig(process.env);
    const app = createApp({
      config,
      apiRateLimitPerIp: 5000,
      apiRateLimitPerUser: 5000,
      authRateLimitMax: 100,
    });

    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'Conc OptLock Org',
        name: 'Req Owner',
        email: `conc-lock-${Date.now()}@b4.test`,
        password: 'StrongPassword123!',
      });
    const ownerToken = reg.body.data.accessToken;

    const inv = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: `conc-pm2-${Date.now()}@b4.test`, role: 'procurement_manager' });
    const pm = await request(app).post('/api/v1/auth/accept-invite').send({
      token: inv.body.data.inviteToken,
      name: 'PM Two',
      password: 'StrongPassword123!',
    });
    const pmToken = pm.body.data.accessToken;

    const wh = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        code: 'WH-OPT1',
        name: 'OPT Hub',
        location: { city: 'Pune', country: 'IN' },
        capacityUnits: 50000,
      });
    const sup = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        code: 'SUP-OPT1',
        name: 'OPT Supplier',
        category: 'parts',
        contact: { name: 'R', email: 'r@opt.test' },
        leadTimeDays: 3,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        sku: 'SKU-OPT1',
        name: 'OPT Part',
        category: 'parts',
        unitCostPaise: 300,
        reorderPoint: 5,
      });

    const createReq = () =>
      request(app)
        .post('/api/v1/procurement/requisitions')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          warehouseId: wh.body.data._id,
          supplierId: sup.body.data._id,
          submit: true,
          items: [{ productId: prod.body.data._id, quantity: 20 }],
        });

    const r1 = await createReq();
    const r2 = await createReq();
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);

    // 1. Concurrent approve race on r1 at version 1 -> 1 succeeds (200), 9 get 409
    const approveRace = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app)
          .post(`/api/v1/procurement/requisitions/${r1.body.data._id}/approve`)
          .set('Authorization', `Bearer ${pmToken}`)
          .send({ version: 1 })
      )
    );
    expect(approveRace.filter((r) => r.status === 200)).toHaveLength(1);
    expect(approveRace.filter((r) => r.status === 409)).toHaveLength(9);

    // 2. Concurrent reject race on r2 at version 1 -> 1 succeeds (200), 9 get 409
    const rejectRace = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app)
          .post(`/api/v1/procurement/requisitions/${r2.body.data._id}/reject`)
          .set('Authorization', `Bearer ${pmToken}`)
          .send({ version: 1, reason: 'duplicate budget check' })
      )
    );
    expect(rejectRace.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rejectRace.filter((r) => r.status === 409)).toHaveLength(9);

    // 3. Concurrent convert-to-po race on r1 at version 2 -> 1 creates PO (201), 9 get 409
    const convertRace = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app)
          .post(`/api/v1/procurement/requisitions/${r1.body.data._id}/convert-to-po`)
          .set('Authorization', `Bearer ${pmToken}`)
          .send({
            version: 2,
            supplierId: sup.body.data._id,
            expectedDeliveryDate: new Date(Date.now() + 86400000).toISOString(),
          })
      )
    );
    const poWinner = convertRace.find((r) => r.status === 201);
    expect(poWinner).toBeDefined();
    expect(convertRace.filter((r) => r.status === 201)).toHaveLength(1);
    expect(convertRace.filter((r) => r.status === 409)).toHaveLength(9);
    expect(await PurchaseOrder.countDocuments({ requisitionId: r1.body.data._id })).toBe(1);
    const finalReq = await Requisition.findById(r1.body.data._id).lean();
    expect(finalReq.version).toBe(3);

    // 4. Receive partial then race 10 concurrent closes at version 2 -> 1 wins (200), 9 get 409
    const rec = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${poWinner.body.data._id}/receive`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        version: 1,
        items: [{ productId: prod.body.data._id, quantityReceived: 10 }],
      });
    expect(rec.status).toBe(201);

    const closeRace = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app)
          .post(`/api/v1/procurement/purchase-orders/${poWinner.body.data._id}/close`)
          .set('Authorization', `Bearer ${pmToken}`)
          .send({ version: 2 })
      )
    );
    expect(closeRace.filter((r) => r.status === 200)).toHaveLength(1);
    expect(closeRace.filter((r) => r.status === 409)).toHaveLength(9);
    const closedPo = await PurchaseOrder.findById(poWinner.body.data._id).lean();
    expect(closedPo.status).toBe('CLOSED');
    expect(closedPo.version).toBe(3);
  }, 60000);

  it('prevents lost updates on shipment optimistic locks and conserves stock across concurrent transfers', async () => {
    const config = loadConfig(process.env);
    const app = createApp({
      config,
      apiRateLimitPerIp: 5000,
      apiRateLimitPerUser: 5000,
      authRateLimitMax: 100,
    });

    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        orgName: 'Conc Ship Transfer Org',
        name: 'Ops Owner',
        email: `conc-ship-${Date.now()}@b4.test`,
        password: 'StrongPassword123!',
      });
    const token = reg.body.data.accessToken;
    const orgId = reg.body.data.user.orgId;

    const whA = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'WH-TR-A',
        name: 'Transfer Hub A',
        location: { city: 'Delhi', country: 'IN' },
        capacityUnits: 100000,
      });
    const whB = await request(app)
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'WH-TR-B',
        name: 'Transfer Hub B',
        location: { city: 'Mumbai', country: 'IN' },
        capacityUnits: 100000,
      });
    const sup = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'SUP-SHIP-C',
        name: 'Ship Supplier',
        category: 'parts',
        contact: { name: 'S', email: 's@shipc.test' },
        leadTimeDays: 2,
      });
    const prod = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sku: 'SKU-SHIP-C',
        name: 'Transfer Part',
        category: 'parts',
        unitCostPaise: 100,
        reorderPoint: 10,
      });

    // Seed WH-A with 200 units and fire 20 concurrent transfers of 15 units each to WH-B
    const seed = await request(app)
      .post('/api/v1/inventory/movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'receipt',
        productId: prod.body.data._id,
        warehouseId: whA.body.data._id,
        quantity: 200,
        unitCostPaise: 100,
      });
    expect(seed.status).toBe(201);

    const transfers = await Promise.all(
      Array.from({ length: 20 }, () =>
        request(app)
          .post('/api/v1/inventory/movements')
          .set('Authorization', `Bearer ${token}`)
          .send({
            type: 'transfer',
            productId: prod.body.data._id,
            warehouseId: whA.body.data._id,
            destinationWarehouseId: whB.body.data._id,
            quantity: 15,
          })
      )
    );
    const okTransfers = transfers.filter((r) => r.status === 201);
    const errTransfers = transfers.filter((r) => r.status === 400);
    expect(okTransfers.length + errTransfers.length).toBe(20);
    expect(okTransfers.length).toBe(13);
    expect(errTransfers.length).toBe(7);

    const balA = await InventoryBalance.findOne({
      orgId,
      productId: prod.body.data._id,
      warehouseId: whA.body.data._id,
    }).lean();
    const balB = await InventoryBalance.findOne({
      orgId,
      productId: prod.body.data._id,
      warehouseId: whB.body.data._id,
    }).lean();
    expect(balA.quantity).toBe(5);
    expect(balB.quantity).toBe(195);
    expect(balA.quantity + balB.quantity).toBe(200);
    expect(balA.totalValuePaise + balB.totalValuePaise).toBe(20000);

    // Create PO + Shipment, then race 10 concurrent PATCH updates at version 1 + 10 concurrent /track syncs
    const reqCreate = await request(app)
      .post('/api/v1/procurement/requisitions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        warehouseId: whA.body.data._id,
        supplierId: sup.body.data._id,
        submit: true,
        items: [{ productId: prod.body.data._id, quantity: 10 }],
      });
    const invPm = await request(app)
      .post('/api/v1/rbac/invites')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: `conc-pm3-${Date.now()}@b4.test`, role: 'procurement_manager' });
    const pm3 = await request(app).post('/api/v1/auth/accept-invite').send({
      token: invPm.body.data.inviteToken,
      name: 'PM3',
      password: 'StrongPassword123!',
    });
    await request(app)
      .post(`/api/v1/procurement/requisitions/${reqCreate.body.data._id}/approve`)
      .set('Authorization', `Bearer ${pm3.body.data.accessToken}`)
      .send({ version: 1 });
    const poRes = await request(app)
      .post(`/api/v1/procurement/requisitions/${reqCreate.body.data._id}/convert-to-po`)
      .set('Authorization', `Bearer ${pm3.body.data.accessToken}`)
      .send({
        version: 2,
        supplierId: sup.body.data._id,
        expectedDeliveryDate: new Date(Date.now() + 86400000).toISOString(),
      });

    const shipRes = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', `Bearer ${token}`)
      .send({ purchaseOrderId: poRes.body.data._id, carrierCode: 'SIM-EXPRESS', distanceKm: 600 });
    expect(shipRes.status).toBe(201);
    const shipId = shipRes.body.data._id;
    const initialHistoryCount = shipRes.body.data.statusHistory.length;

    const patchRace = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        request(app)
          .patch(`/api/v1/shipments/${shipId}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ origin: `Hub-${idx}`, version: 1 })
      )
    );
    expect(patchRace.filter((r) => r.status === 200)).toHaveLength(1);
    expect(patchRace.filter((r) => r.status === 409)).toHaveLength(9);

    const trackRace = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app)
          .post(`/api/v1/shipments/${shipId}/track`)
          .set('Authorization', `Bearer ${token}`)
          .send({ action: 'advance' })
      )
    );
    const trackWins = trackRace.filter((r) => r.status === 200).length;
    expect(trackWins).toBeGreaterThanOrEqual(1);
    const updatedShip = await Shipment.findById(shipId).lean();
    expect(updatedShip.version).toBe(2 + trackWins);
    expect(updatedShip.statusHistory).toHaveLength(initialHistoryCount + trackWins);
  }, 60000);
});

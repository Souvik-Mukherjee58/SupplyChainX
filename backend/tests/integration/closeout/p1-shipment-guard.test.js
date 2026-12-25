// Purpose: overnight-5 L1/P1. The shipment guard protects only inside the shipment's transaction, so it refuses to run without one; and the real concurrent path is covered: a cancel committing while a shipment is being created makes the creation conflict, retry, re-read the order and be refused.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { loadConfig } from '../../../src/config/env.js';
import { PurchaseOrder } from '../../../src/modules/procurement/model.js';
import { shipmentGuardRepository } from '../../../src/modules/procurement/shipmentGuard.repository.js';
import { setupPoForOrg } from '../helpers/poFixture.js';

describe('shipment guard (P1)', () => {
  it('refuses to run outside a transaction', async () => {
    await expect(
      shipmentGuardRepository.claimForShipment({
        id: new mongoose.Types.ObjectId(),
        orgId: new mongoose.Types.ObjectId(),
      })
    ).rejects.toThrow(/transaction/);
  });

  it('a cancel committing during shipment creation makes the creation retry and be refused', async () => {
    const app = createApp({ config: loadConfig(process.env), authRateLimitMax: 1000 });
    const org = await setupPoForOrg(app, `p1-${crypto.randomUUID()}@shp.test`, 'P1 Org');
    const auth = { Authorization: `Bearer ${org.token}` };
    // Another transaction has cancelled the order but not committed yet.
    const other = await mongoose.startSession();
    other.startTransaction();
    await PurchaseOrder.updateOne(
      { _id: org.poId },
      { $set: { status: 'CANCELLED' } },
      { session: other }
    );
    const creating = request(app)
      .post('/api/v1/shipments')
      .set(auth)
      .send({ purchaseOrderId: org.poId, carrierCode: 'SIM-EXPRESS' })
      .then((res) => res);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await other.commitTransaction();
    await other.endSession();
    const res = await creating;
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
    expect(
      await mongoose.connection
        .collection('shipments')
        .countDocuments({ purchaseOrderId: new mongoose.Types.ObjectId(org.poId) })
    ).toBe(0);
  });
});

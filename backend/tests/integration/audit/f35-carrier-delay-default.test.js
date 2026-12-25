// Purpose: J5 / audit-1 F35. A tracked delay without delayHours uses the carrier's own default (24 h for Priority Air, 48 h otherwise); an explicit delayHours still wins.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { trackShipmentSchema } from '../../../src/modules/shipments/schema.js';
import { Shipment } from '../../../src/modules/shipments/model.js';
import { shipmentService } from '../../../src/modules/shipments/service.js';

const HOUR = 3600 * 1000;

/** ETA shift, in hours, of one tracked delay for this carrier and request body. */
async function delayShift(/** @type {string} */ carrierCode, /** @type {object} */ body) {
  const orgId = new mongoose.Types.ObjectId();
  const eta = new Date(Date.now() + 10 * 24 * HOUR);
  const shipment = await Shipment.create({
    orgId,
    shipmentNumber: `SHP-F35-${carrierCode}-${Date.now()}`,
    purchaseOrderId: new mongoose.Types.ObjectId(),
    supplierId: new mongoose.Types.ObjectId(),
    warehouseId: new mongoose.Types.ObjectId(),
    carrierCode,
    trackingNumber: `TRK-F35-${Math.random()}`,
    destination: 'Pune',
    expectedDeliveryDate: eta,
    eta,
  });
  const next = await shipmentService.syncTracking({
    orgId,
    id: String(shipment._id),
    actorUserId: new mongoose.Types.ObjectId(),
    actorRole: 'owner',
    data: /** @type {any} */ (trackShipmentSchema.parse(body)),
  });
  return Math.round((new Date(next.eta).getTime() - eta.getTime()) / HOUR);
}

describe('carrier delay defaults (F35)', () => {
  it('Priority Air delays 24 h by default, other carriers 48 h, explicit hours win', async () => {
    expect(await delayShift('SIM-BACKUP-AIR', { action: 'delay' })).toBe(24);
    expect(await delayShift('SIM-EXPRESS', { action: 'delay' })).toBe(48);
    expect(await delayShift('SIM-BACKUP-AIR', { action: 'delay', delayHours: 6 })).toBe(6);
  });
});

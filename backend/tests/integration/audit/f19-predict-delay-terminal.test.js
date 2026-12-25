// Purpose: J5 / audit-1 F19. A delay prediction for a shipment that is already DELIVERED or CANCELLED is refused (409 INVALID_STATE) before any ML call: it would only raise a "delay risk" alert for a finished shipment and log a prediction that can never be evaluated.
import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../../src/config/env.js';
import { PredictionLog } from '../../../src/modules/anomalies/model.js';
import { Notification } from '../../../src/modules/notifications/model.js';
import { Shipment } from '../../../src/modules/shipments/model.js';
import { shipmentService } from '../../../src/modules/shipments/service.js';

describe('predict-delay on a finished shipment (F19)', () => {
  it.each(['DELIVERED', 'CANCELLED'])(
    'refuses a %s shipment without calling ML',
    async (status) => {
      const orgId = new mongoose.Types.ObjectId();
      const shipment = await Shipment.create({
        orgId,
        shipmentNumber: `SHP-F19-${status}`,
        purchaseOrderId: new mongoose.Types.ObjectId(),
        supplierId: new mongoose.Types.ObjectId(),
        warehouseId: new mongoose.Types.ObjectId(),
        carrierCode: 'SIM-EXPRESS',
        trackingNumber: `TRK-F19-${status}`,
        destination: 'Pune',
        expectedDeliveryDate: new Date(Date.now() + 86400000),
        eta: new Date(Date.now() + 86400000),
        status,
      });
      const fetchImpl = vi.fn();
      const outcome = await shipmentService
        .predictDeliveryDelay({
          orgId,
          id: String(shipment._id),
          actorUserId: new mongoose.Types.ObjectId(),
          actorRole: 'owner',
          config: loadConfig({
            ...process.env,
            ML_SERVICE_URL: 'http://ml.test',
            ML_INTERNAL_TOKEN: 'internal-token',
          }),
          fetchImpl: /** @type {any} */ (fetchImpl),
        })
        .catch((/** @type {any} */ err) => err);
      expect(outcome).toMatchObject({ statusCode: 409, code: 'INVALID_STATE' });
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(await PredictionLog.countDocuments({ orgId })).toBe(0);
      expect(await Notification.countDocuments({ orgId })).toBe(0);
    }
  );
});

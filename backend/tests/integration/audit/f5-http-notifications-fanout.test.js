// Purpose: J5 / audit-1 F5. A notification raised on an HTTP path (shipment delayed on track) reaches users connected to other API replicas: it is published on the Redis notifications channel, and the replica that raised it does not deliver it twice when its own message comes back.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { Shipment } from '../../../src/modules/shipments/model.js';
import { shipmentService } from '../../../src/modules/shipments/service.js';
import { relayNotificationMessage } from '../../../src/realtime/socket.js';

function recordingIo() {
  /** @type {Array<{ event: string, payload: any }>} */
  const emitted = [];
  return {
    emitted,
    to: () => ({
      emit: (/** @type {string} */ event, /** @type {any} */ payload) =>
        emitted.push({ event, payload }),
    }),
  };
}

describe('HTTP-raised notifications fan out to every replica (F5)', () => {
  it('publishes a shipment-delayed notification and does not echo it locally', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const shipment = await Shipment.create({
      orgId,
      shipmentNumber: 'SHP-F5-1',
      purchaseOrderId: new mongoose.Types.ObjectId(),
      supplierId: new mongoose.Types.ObjectId(),
      warehouseId: new mongoose.Types.ObjectId(),
      carrierCode: 'SIM-EXPRESS',
      trackingNumber: 'TRK-F5-1',
      destination: 'Pune',
      expectedDeliveryDate: new Date(Date.now() + 86400000),
      eta: new Date(Date.now() + 86400000),
    });
    /** @type {string[]} */
    const published = [];
    const redisPublisher = {
      status: 'ready',
      async publish(/** @type {string} */ _channel, /** @type {string} */ raw) {
        published.push(raw);
        return 1;
      },
    };
    const replicaA = recordingIo();
    await shipmentService.syncTracking({
      orgId,
      id: String(shipment._id),
      actorUserId: new mongoose.Types.ObjectId(),
      actorRole: 'owner',
      data: { action: 'delay', delayHours: 48 },
      io: /** @type {any} */ (replicaA),
      redisPublisher: /** @type {any} */ (redisPublisher),
    });

    expect(replicaA.emitted.map((e) => e.payload?.type)).toEqual(['shipment_delayed']);
    expect(published).toHaveLength(1);
    const message = JSON.parse(String(published[0]));
    expect(message).toMatchObject({ orgId: String(orgId), eventName: 'notification:created' });
    expect(message.payload.type).toBe('shipment_delayed');

    // Its own message coming back over pub/sub is not delivered again on replica A...
    expect(relayNotificationMessage(/** @type {any} */ (replicaA), published[0])).toBe(false);
    expect(replicaA.emitted).toHaveLength(1);
    // ...while another replica delivers it to its sockets.
    const replicaB = recordingIo();
    expect(
      relayNotificationMessage(/** @type {any} */ (replicaB), published[0], null, 'replica-b')
    ).toBe(true);
    expect(replicaB.emitted.map((e) => e.payload?.type)).toEqual(['shipment_delayed']);
  });
});

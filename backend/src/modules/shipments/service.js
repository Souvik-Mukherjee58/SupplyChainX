// @ts-check
import crypto from 'node:crypto';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { emitToOrg } from '../../realtime/socket.js';
import { auditService } from '../audit/service.js';
import { createCarrierAdapter } from './carrierAdapter.js';
import { executePredictDeliveryDelay } from './delayPredictor.js';
import { shipmentRepository } from './repository.js';
import {
  notifyCreateDelayIfNeeded,
  notifyTrackDelayIfTriggered,
  recordDeliveredMetrics,
  resolveShipmentContext,
} from './shipmentHelpers.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/events.js').NotificationEventPayload} NotificationEventPayload */
/** @typedef {import('../../types/events.js').SocketServerLike} SocketServerLike */
/** @typedef {import('../../types/requests.js').CreateShipmentInput} CreateShipmentInput */
/** @typedef {import('../../types/requests.js').ListShipmentsQuery} ListShipmentsQuery */
/** @typedef {import('../../types/requests.js').TrackShipmentInput} TrackShipmentInput */
/** @typedef {import('../../types/requests.js').UpdateShipmentInput} UpdateShipmentInput */

function genShipmentNumber() {
  const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rnd = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `SHP-${ts}-${rnd}`;
}

export const shipmentService = {
  /** @param {ListShipmentsQuery & { orgId: IdLike }} params */
  async list({ orgId, page, limit, status, delayed, purchaseOrderId, supplierId }) {
    const { items, total } = await shipmentRepository.findPaginated({
      orgId,
      page,
      limit,
      status,
      delayed,
      purchaseOrderId,
      supplierId,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  /** @param {{ orgId: IdLike, id: string }} params */
  async getById({ orgId, id }) {
    const doc = await shipmentRepository.findByIdPopulated(id, orgId);
    if (!doc) {
      throw new AppError(404, 'NOT_FOUND', 'Shipment not found');
    }
    return doc;
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   data: CreateShipmentInput,
   *   requestId?: string | null | undefined,
   *   io?: SocketServerLike | null | undefined
   * }} params
   */
  async create({ orgId, actorUserId, actorRole, data, requestId, io = null }) {
    const { shipment, notification } = await withTransaction(async (session) => {
      const { po, origin, destination } = await resolveShipmentContext({
        purchaseOrderId: data.purchaseOrderId,
        orgId,
        data,
        session,
      });

      const tracking = createCarrierAdapter(data.carrierCode).createTracking({
        orgId,
        poNumber: po.poNumber,
        origin,
        destination,
        expectedDeliveryDate: po.expectedDeliveryDate,
        simulatedDelayHours: data.simulatedDelayHours,
      });

      const shipment = await shipmentRepository.create(
        {
          orgId,
          shipmentNumber: genShipmentNumber(),
          purchaseOrderId: po._id,
          supplierId: po.supplierId,
          warehouseId: po.warehouseId,
          carrierCode: tracking.carrierCode,
          trackingNumber: tracking.trackingNumber,
          origin,
          destination,
          distanceKm: data.distanceKm,
          expectedDeliveryDate: po.expectedDeliveryDate,
          eta: tracking.eta,
          status: tracking.status,
          delayed: tracking.delayed,
          delayReason: tracking.delayReason,
          statusHistory: [tracking.checkpoint],
          version: 1,
        },
        session
      );

      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'shipment.create',
          resource: 'shipments',
          resourceId: shipment._id,
          details: {
            shipmentNumber: shipment.shipmentNumber,
            purchaseOrderId: po._id.toString(),
            carrierCode: shipment.carrierCode,
            delayed: shipment.delayed,
          },
          requestId,
        },
        session
      );

      const notification = await notifyCreateDelayIfNeeded({ orgId, shipment, po, session });
      return { shipment, notification };
    });

    if (io && notification) {
      emitToOrg(io, orgId, 'notification:created', notification);
    }

    return shipment;
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   id: string,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   data: UpdateShipmentInput,
   *   requestId?: string | null | undefined
   * }} params
   */
  async update({ orgId, id, actorUserId, actorRole, data, requestId }) {
    return withTransaction(async (session) => {
      const current = await shipmentRepository.findByIdAndOrg(id, orgId, session);
      if (!current) {
        throw new AppError(404, 'NOT_FOUND', 'Shipment not found');
      }
      const { version, ...updates } = data;
      const updated = await shipmentRepository.updateByIdAndOrg(
        { id, orgId, updates, version },
        session
      );
      if (!updated) {
        throw new AppError(409, 'CONFLICT', 'Shipment was modified concurrently');
      }
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'shipment.update',
          resource: 'shipments',
          resourceId: updated._id,
          details: updates,
          requestId,
        },
        session
      );
      return updated;
    });
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   id: string,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   requestId?: string | null | undefined
   * }} params
   */
  async remove({ orgId, id, actorUserId, actorRole, requestId }) {
    return withTransaction(async (session) => {
      const deleted = await shipmentRepository.deleteByIdAndOrg(id, orgId, session);
      if (!deleted) {
        throw new AppError(404, 'NOT_FOUND', 'Shipment not found');
      }
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'shipment.delete',
          resource: 'shipments',
          resourceId: deleted._id,
          details: { shipmentNumber: deleted.shipmentNumber },
          requestId,
        },
        session
      );
      return { deleted: true, id: deleted._id.toString() };
    });
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   id: string,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   data: TrackShipmentInput,
   *   requestId?: string | null | undefined,
   *   io?: SocketServerLike | null | undefined
   * }} params
   */
  async syncTracking({ orgId, id, actorUserId, actorRole, data, requestId, io = null }) {
    const { nextDoc, notification } = await withTransaction(async (session) => {
      const current = await shipmentRepository.findByIdAndOrg(id, orgId, session);
      if (!current) {
        throw new AppError(404, 'NOT_FOUND', 'Shipment not found');
      }
      if (current.status === 'DELIVERED' || current.status === 'CANCELLED') {
        throw new AppError(409, 'INVALID_TRANSITION', `Shipment is already ${current.status}`);
      }

      const trackUpdate = createCarrierAdapter(current.carrierCode).fetchTrackingUpdate(
        current,
        data
      );
      const supplierMetricsRecorded = await recordDeliveredMetrics({
        orgId,
        current,
        trackUpdate,
        session,
      });
      const updates = {
        status: trackUpdate.status,
        eta: trackUpdate.eta,
        delayed: trackUpdate.delayed,
        delayReason: trackUpdate.delayReason,
        deliveredAt: trackUpdate.deliveredAt,
        ...(supplierMetricsRecorded ? { supplierMetricsRecorded: true } : {}),
      };

      const nextDoc = await shipmentRepository.pushTrackingUpdate(
        { id, orgId, version: current.version, updates, checkpoint: trackUpdate.checkpoint },
        session
      );
      if (!nextDoc) {
        throw new AppError(409, 'CONFLICT', 'Shipment was modified concurrently');
      }

      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'shipment.track_sync',
          resource: 'shipments',
          resourceId: nextDoc._id,
          details: {
            shipmentNumber: nextDoc.shipmentNumber,
            action: data.action,
            status: nextDoc.status,
            delayed: nextDoc.delayed,
          },
          requestId,
        },
        session
      );

      const notification = await notifyTrackDelayIfTriggered({ orgId, current, nextDoc, session });
      return { nextDoc, notification };
    });

    if (io && notification) {
      emitToOrg(io, orgId, 'notification:created', notification);
    }

    return nextDoc;
  },

  /** @param {Parameters<typeof executePredictDeliveryDelay>[0]} params */
  async predictDeliveryDelay(params) {
    return executePredictDeliveryDelay(params);
  },
};

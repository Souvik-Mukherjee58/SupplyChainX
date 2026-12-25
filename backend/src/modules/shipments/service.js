// Purpose: Business rules for shipments; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { deliverNotification } from '../../realtime/socket.js';
import { auditService } from '../audit/service.js';
import { executePredictDeliveryDelay } from './delayPredictor.js';
import { shipmentRepository } from './repository.js';
import { forbiddenEdits } from './shipmentStateMachine.js';
import { createShipmentInSession, syncTrackingInSession } from './shipmentTxHelpers.js';
import { cancelShipmentInSession } from './cancelShipment.js';

/** @typedef {import('../../types/common.js').RedisClientLike} RedisClientLike */
/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../middleware/idempotencyKey.js').IdempotentCompletion} IdempotentCompletion */
/** @typedef {import('../../types/common.js').OrgIdLike} OrgIdLike */
/** @typedef {import('../../types/common.js').ShipmentId} ShipmentId */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/events.js').SocketServerLike} SocketServerLike */
/** @typedef {import('../../types/requests.js').CreateShipmentInput} CreateShipmentInput */
/** @typedef {import('../../types/requests.js').ListShipmentsQuery} ListShipmentsQuery */
/** @typedef {import('../../types/requests.js').TrackShipmentInput} TrackShipmentInput */
/** @typedef {import('../../types/requests.js').UpdateShipmentInput} UpdateShipmentInput */

/**
 * H3: refuse an edit the shipment's status does not allow (409 INVALID_STATE, naming the fields).
 * @param {string} status
 * @param {string[]} fields
 */
function assertEditable(status, fields) {
  const forbidden = forbiddenEdits(status, fields);
  if (forbidden.length > 0) {
    throw new AppError(
      409,
      'INVALID_STATE',
      `A ${status} shipment cannot change ${forbidden.join(', ')}`,
      { status, fields: forbidden }
    );
  }
}

export const shipmentService = {
  /** @param {ListShipmentsQuery & { orgId: OrgIdLike }} params */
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

  /** @param {{ orgId: OrgIdLike, id: ShipmentId }} params */
  async getById({ orgId, id }) {
    const doc = await shipmentRepository.findByIdPopulated(id, orgId);
    if (!doc) throw new AppError(404, 'NOT_FOUND', 'Shipment not found');
    return doc;
  },

  /**
   * @param {{
   *   orgId: OrgIdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   data: CreateShipmentInput,
   *   requestId?: string | null | undefined,
   *   io?: SocketServerLike | null | undefined,
   *   redisPublisher?: RedisClientLike | null | undefined,
   *   completeIdempotency?: IdempotentCompletion
   * }} params
   */
  async create({
    orgId,
    actorUserId,
    actorRole,
    data,
    requestId,
    io = null,
    redisPublisher = null,
    completeIdempotency = null,
  }) {
    const { shipment, notification } = await withTransaction(async (session) => {
      const created = await createShipmentInSession(
        { orgId, actorUserId, actorRole, data, requestId },
        session
      );
      await completeIdempotency?.(session, created.shipment);
      return created;
    });
    await deliverNotification({ io, redisPublisher, notification, orgId });
    return shipment;
  },

  /**
   * @param {{
   *   orgId: OrgIdLike,
   *   id: ShipmentId,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   data: UpdateShipmentInput,
   *   requestId?: string | null | undefined
   * }} params
   */
  async update({ orgId, id, actorUserId, actorRole, data, requestId }) {
    return withTransaction(async (session) => {
      const current = await shipmentRepository.findByIdAndOrg(id, orgId, session);
      if (!current) throw new AppError(404, 'NOT_FOUND', 'Shipment not found');
      const { version, ...updates } = data;
      assertEditable(current.status, Object.keys(updates));
      const updated = await shipmentRepository.updateByIdAndOrg(
        { id, orgId, updates, version },
        session
      );
      if (!updated) throw new AppError(409, 'CONFLICT', 'Shipment was modified concurrently');
      await auditService.recordFor(
        { orgId, actorUserId, actorRole, requestId },
        {
          action: 'shipment.update',
          resource: 'shipments',
          resourceId: updated._id,
          details: updates,
        },
        session
      );
      return updated;
    });
  },

  /**
   * @param {{
   *   orgId: OrgIdLike,
   *   id: ShipmentId,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   requestId?: string | null | undefined
   * }} params
   */
  async remove({ orgId, id, actorUserId, actorRole, requestId }) {
    return withTransaction(async (session) => {
      const deleted = await shipmentRepository.deleteByIdAndOrg(id, orgId, session);
      if (!deleted) throw new AppError(404, 'NOT_FOUND', 'Shipment not found');
      await auditService.recordFor(
        { orgId, actorUserId, actorRole, requestId },
        {
          action: 'shipment.delete',
          resource: 'shipments',
          resourceId: deleted._id,
          details: { shipmentNumber: deleted.shipmentNumber },
        },
        session
      );
      return { deleted: true, id: deleted._id.toString() };
    });
  },

  /**
   * @param {{
   *   orgId: OrgIdLike,
   *   id: ShipmentId,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   data: TrackShipmentInput,
   *   requestId?: string | null | undefined,
   *   io?: SocketServerLike | null | undefined,
   *   redisPublisher?: RedisClientLike | null | undefined
   * }} params
   */
  async syncTracking(params) {
    const { orgId, id, actorUserId, actorRole, data, requestId } = params;
    const { nextDoc, notification } = await withTransaction((session) =>
      syncTrackingInSession({ orgId, id, actorUserId, actorRole, data, requestId }, session)
    );
    await deliverNotification({
      io: params.io,
      redisPublisher: params.redisPublisher,
      notification,
      orgId,
    });
    return nextDoc;
  },

  /**
   * L2: cancel a shipment, then announce it like a tracking update.
   * @param {Parameters<typeof cancelShipmentInSession>[0] & {
   *   io?: SocketServerLike | null | undefined,
   *   redisPublisher?: RedisClientLike | null | undefined
   * }} params
   */
  async cancel({ io = null, redisPublisher = null, ...params }) {
    const { cancelled, notification } = await withTransaction((session) =>
      cancelShipmentInSession(params, session)
    );
    await deliverNotification({ io, redisPublisher, notification, orgId: params.orgId });
    return cancelled;
  },

  /** @param {Parameters<typeof executePredictDeliveryDelay>[0]} params */
  async predictDeliveryDelay(params) {
    return executePredictDeliveryDelay(params);
  },
};

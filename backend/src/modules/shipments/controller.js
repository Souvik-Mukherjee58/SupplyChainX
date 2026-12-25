// Purpose: HTTP adapter for shipments: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { ShipmentId } from '@supplychainx/shared/ids';
import { getValidated } from '../../middleware/validate.js';
import { getActorContext, sendSuccess } from '../../utils/envelope.js';
import { transactionalCompletion } from '../../middleware/idempotencyKey.js';
import { invalidateDashboardCache } from '../dashboard/cache.js';
import {
  cancelShipmentSchema,
  createShipmentSchema,
  listShipmentsQuerySchema,
  predictDelayBodySchema,
  shipmentIdParamSchema,
  trackShipmentSchema,
  updateShipmentSchema,
} from './schema.js';
import { shipmentService } from './service.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

/**
 * @param {AppConfig} config
 * @param {FetchFn} fetchImpl
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handlePredictDelay(config, fetchImpl, req, res) {
  const body = getValidated(req, 'body', predictDelayBodySchema);
  const prediction = await shipmentService.predictDeliveryDelay({
    ...getActorContext(req),
    id: ShipmentId(getValidated(req, 'params', shipmentIdParamSchema).id),
    config,
    fetchImpl,
    io: req.app?.locals?.io || null,
    redisPublisher: req.app?.locals?.redisClient || null,
    weatherRiskScore: body.weatherRiskScore,
    isPeakSeason: body.isPeakSeason ?? null,
  });
  return sendSuccess(res, prediction);
}

/**
 * L2: cancel a shipment.
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleShipmentCancel(req, res) {
  const actor = getActorContext(req);
  const cancelled = await shipmentService.cancel({
    ...actor,
    id: ShipmentId(getValidated(req, 'params', shipmentIdParamSchema).id),
    data: getValidated(req, 'body', cancelShipmentSchema),
    io: req.app?.locals?.io || null,
    redisPublisher: req.app?.locals?.redisClient || null,
  });
  await invalidateDashboardCache(req.app?.locals?.redisClient, actor.orgId);
  return sendSuccess(res, cancelled);
}

/**
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleShipmentTrack(req, res) {
  const body = getValidated(req, 'body', trackShipmentSchema);
  const actor = getActorContext(req);
  const updated = await shipmentService.syncTracking({
    ...actor,
    id: ShipmentId(getValidated(req, 'params', shipmentIdParamSchema).id),
    data: body,
    io: req.app?.locals?.io || null,
    redisPublisher: req.app?.locals?.redisClient || null,
  });
  await invalidateDashboardCache(req.app?.locals?.redisClient, actor.orgId);
  return sendSuccess(res, updated);
}

/**
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleShipmentList(req, res) {
  const query = getValidated(req, 'query', listShipmentsQuerySchema);
  const result = await shipmentService.list({ orgId: getActorContext(req).orgId, ...query });
  return sendSuccess(res, result.items, result.meta);
}

/**
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleShipmentCreate(req, res) {
  const body = getValidated(req, 'body', createShipmentSchema);
  const created = await shipmentService.create({
    ...getActorContext(req),
    data: body,
    io: req.app?.locals?.io || null,
    redisPublisher: req.app?.locals?.redisClient || null,
    completeIdempotency: transactionalCompletion(res, 201),
  });
  return sendSuccess(res, created, {}, 201);
}

/**
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleShipmentUpdate(req, res) {
  const body = getValidated(req, 'body', updateShipmentSchema);
  const updated = await shipmentService.update({
    ...getActorContext(req),
    id: ShipmentId(getValidated(req, 'params', shipmentIdParamSchema).id),
    data: body,
  });
  return sendSuccess(res, updated);
}

/**
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleShipmentRemove(req, res) {
  const result = await shipmentService.remove({
    ...getActorContext(req),
    id: ShipmentId(getValidated(req, 'params', shipmentIdParamSchema).id),
  });
  return sendSuccess(res, result);
}

/**
 * @param {AppConfig} config
 * @param {{ fetchImpl?: FetchFn | undefined }} [deps]
 */
export function createShipmentController(config, { fetchImpl = globalThis.fetch } = {}) {
  return {
    list: handleShipmentList,

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async getById(req, res) {
      const doc = await shipmentService.getById({
        orgId: getActorContext(req).orgId,
        id: ShipmentId(getValidated(req, 'params', shipmentIdParamSchema).id),
      });
      return sendSuccess(res, doc);
    },

    create: handleShipmentCreate,
    track: handleShipmentTrack,
    cancel: handleShipmentCancel,
    predictDelay: (/** @type {AuthenticatedRequest} */ req, /** @type {ExpressResponse} */ res) =>
      handlePredictDelay(config, fetchImpl, req, res),
    update: handleShipmentUpdate,
    remove: handleShipmentRemove,
  };
}

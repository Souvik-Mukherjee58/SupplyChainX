// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { getActorContext, sendSuccess } from '../../utils/envelope.js';
import { invalidateDashboardCache } from '../dashboard/cache.js';
import {
  createShipmentSchema,
  listShipmentsQuerySchema,
  predictDelayBodySchema,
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
    id: String(req.params.id ?? ''),
    config,
    fetchImpl,
    io: req.app?.locals?.io || null,
    weatherRiskScore: body.weatherRiskScore,
    isPeakSeason: body.isPeakSeason ?? null,
  });
  return sendSuccess(res, prediction);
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
    id: String(req.params.id ?? ''),
    data: body,
    io: req.app?.locals?.io || null,
  });
  await invalidateDashboardCache(req.app?.locals?.redisClient, actor.orgId);
  return sendSuccess(res, updated);
}

/**
 * @param {AppConfig} config
 * @param {{ fetchImpl?: FetchFn | undefined }} [deps]
 */
export function createShipmentController(config, { fetchImpl = globalThis.fetch } = {}) {
  return {
    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async list(req, res) {
      const query = getValidated(req, 'query', listShipmentsQuerySchema);
      const result = await shipmentService.list({ orgId: req.user?.orgId ?? '', ...query });
      return sendSuccess(res, result.items, result.meta);
    },

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async getById(req, res) {
      const doc = await shipmentService.getById({
        orgId: req.user?.orgId ?? '',
        id: String(req.params.id ?? ''),
      });
      return sendSuccess(res, doc);
    },

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async create(req, res) {
      const body = getValidated(req, 'body', createShipmentSchema);
      const created = await shipmentService.create({
        ...getActorContext(req),
        data: body,
        io: req.app?.locals?.io || null,
      });
      return sendSuccess(res, created, {}, 201);
    },

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    track: handleShipmentTrack,

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    predictDelay: (req, res) => handlePredictDelay(config, fetchImpl, req, res),

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async update(req, res) {
      const body = getValidated(req, 'body', updateShipmentSchema);
      const updated = await shipmentService.update({
        ...getActorContext(req),
        id: String(req.params.id ?? ''),
        data: body,
      });
      return sendSuccess(res, updated);
    },

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async remove(req, res) {
      const result = await shipmentService.remove({
        ...getActorContext(req),
        id: String(req.params.id ?? ''),
      });
      return sendSuccess(res, result);
    },
  };
}

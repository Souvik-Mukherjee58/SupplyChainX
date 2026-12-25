// Purpose: Express routes for shipments: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { idempotencyKeyMiddleware } from '../../middleware/idempotencyKey.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import {
  cancelShipmentSchema,
  createShipmentSchema,
  listShipmentsQuerySchema,
  predictDelayBodySchema,
  shipmentIdParamSchema,
  trackShipmentSchema,
  updateShipmentSchema,
} from './schema.js';
import { createShipmentController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').RouterDeps} RouterDeps */

/**
 * @param {AppConfig} config
 * @param {RouterDeps} [deps]
 */
export function createShipmentsRouter(config, { fetchImpl } = {}) {
  const router = Router();
  const controller = createShipmentController(config, { fetchImpl });
  router.use(authenticate(config));

  router.get(
    '/',
    requirePermission('shipments', 'read'),
    validate({ query: listShipmentsQuerySchema }),
    asyncHandler(controller.list)
  );
  router.get(
    '/:id',
    requirePermission('shipments', 'read'),
    validate({ params: shipmentIdParamSchema }),
    asyncHandler(controller.getById)
  );
  router.post(
    '/',
    requirePermission('shipments', 'create'),
    idempotencyKeyMiddleware(),
    validate({ body: createShipmentSchema }),
    asyncHandler(controller.create)
  );
  router.post(
    '/:id/track',
    requirePermission('shipments', 'update'),
    validate({ params: shipmentIdParamSchema, body: trackShipmentSchema }),
    asyncHandler(controller.track)
  );
  // L2: cancel a shipment that has not reached its last leg.
  router.post(
    '/:id/cancel',
    requirePermission('shipments', 'update'),
    validate({ params: shipmentIdParamSchema, body: cancelShipmentSchema }),
    asyncHandler(controller.cancel)
  );
  router.post(
    '/:id/predict-delay',
    requirePermission('shipments', 'update'),
    validate({ params: shipmentIdParamSchema, body: predictDelayBodySchema }),
    asyncHandler(controller.predictDelay)
  );
  router.patch(
    '/:id',
    requirePermission('shipments', 'update'),
    validate({ params: shipmentIdParamSchema, body: updateShipmentSchema }),
    asyncHandler(controller.update)
  );
  router.delete(
    '/:id',
    requirePermission('shipments', 'delete'),
    validate({ params: shipmentIdParamSchema }),
    asyncHandler(controller.remove)
  );

  return router;
}

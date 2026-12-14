// Purpose: Express routes for forecast: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { demandForecastSchema } from './schema.js';
import { createForecastController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').RouterDeps} RouterDeps */

/**
 * @param {AppConfig} config
 * @param {RouterDeps} [deps]
 */
export function createForecastRouter(config, { fetchImpl } = {}) {
  const router = Router();
  const controller = createForecastController(config, { fetchImpl });

  router.use(authenticate(config));

  router.post(
    '/demand',
    requirePermission('forecasts', 'read'),
    validate({ body: demandForecastSchema }),
    asyncHandler(controller.predictDemand)
  );

  return router;
}

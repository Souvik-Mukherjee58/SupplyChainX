// Purpose: Express routes for analytics: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { analyticsFilterQuerySchema } from './schema.js';
import { analyticsController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */

/** @param {AppConfig} config */
export function createAnalyticsRouter(config) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/overview',
    requirePermission('analytics', 'read'),
    validate({ query: analyticsFilterQuerySchema }),
    asyncHandler(analyticsController.overview)
  );

  router.get(
    '/export',
    requirePermission('analytics', 'read'),
    validate({ query: analyticsFilterQuerySchema }),
    asyncHandler(analyticsController.exportCsv)
  );

  return router;
}

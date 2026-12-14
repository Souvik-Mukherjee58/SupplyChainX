// Purpose: Express routes for dashboard: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { dashboardSummaryQuerySchema } from './schema.js';
import { dashboardController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */

/** @param {AppConfig} config */
export function createDashboardRouter(config) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/summary',
    requirePermission('dashboard', 'read'),
    validate({ query: dashboardSummaryQuerySchema }),
    asyncHandler(dashboardController.summary)
  );

  return router;
}

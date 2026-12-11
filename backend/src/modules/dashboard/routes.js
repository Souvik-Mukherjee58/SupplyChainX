import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { dashboardSummaryQuerySchema } from './schema.js';
import { dashboardController } from './controller.js';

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

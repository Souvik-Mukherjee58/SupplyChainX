// Purpose: Express routes for anomalies: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import {
  acknowledgeAnomalySchema,
  anomalyIdParamSchema,
  listAnomaliesQuerySchema,
  listPredictionsQuerySchema,
} from './schema.js';
import { anomalyController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */

/** @param {AppConfig} config */
export function createAnomaliesRouter(config) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/',
    requirePermission('anomalies', 'read'),
    validate({ query: listAnomaliesQuerySchema }),
    asyncHandler(anomalyController.list)
  );

  router.get(
    '/predictions',
    requirePermission('anomalies', 'read'),
    validate({ query: listPredictionsQuerySchema }),
    asyncHandler(anomalyController.listPredictions)
  );

  router.get(
    '/:id',
    requirePermission('anomalies', 'read'),
    validate({ params: anomalyIdParamSchema }),
    asyncHandler(anomalyController.getById)
  );

  router.post(
    '/:id/acknowledge',
    requirePermission('anomalies', 'acknowledge'),
    validate({ params: anomalyIdParamSchema, body: acknowledgeAnomalySchema }),
    asyncHandler(anomalyController.acknowledge)
  );

  // F20: OPEN or ACKNOWLEDGED -> RESOLVED, by the roles that acknowledge.
  router.post(
    '/:id/resolve',
    requirePermission('anomalies', 'acknowledge'),
    validate({ params: anomalyIdParamSchema, body: acknowledgeAnomalySchema }),
    asyncHandler(anomalyController.resolve)
  );

  return router;
}

// Purpose: Express routes for audit: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { listAuditQuerySchema } from './schema.js';
import { auditController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */

/** @param {AppConfig} config */
export function createAuditRouter(config) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/',
    requirePermission('audit', 'read'),
    validate({ query: listAuditQuerySchema }),
    asyncHandler(auditController.list)
  );

  return router;
}

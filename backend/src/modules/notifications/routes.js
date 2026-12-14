// Purpose: Express routes for notifications: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { listNotificationsQuerySchema, notificationIdParamSchema } from './schema.js';
import { notificationController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */

/** @param {AppConfig} config */
export function createNotificationsRouter(config) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/',
    requirePermission('notifications', 'read'),
    validate({ query: listNotificationsQuerySchema }),
    asyncHandler(notificationController.list)
  );

  router.post(
    '/read-all',
    requirePermission('notifications', 'update'),
    asyncHandler(notificationController.markAllRead)
  );

  router.patch(
    '/:id/read',
    requirePermission('notifications', 'update'),
    validate({ params: notificationIdParamSchema }),
    asyncHandler(notificationController.markRead)
  );

  return router;
}

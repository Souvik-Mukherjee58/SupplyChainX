// Purpose: Express routes for rbac: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import {
  inviteUserSchema,
  listUsersQuerySchema,
  updateUserRoleSchema,
  updateUserStatusSchema,
  userIdParamSchema,
} from './schema.js';
import { createRbacController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */

/**
 * @param {AppConfig} config
 * @param {Parameters<typeof createRbacController>[1]} [deps]
 */
export function createRbacRouter(config, deps) {
  const router = Router();
  const controller = createRbacController(config, deps);

  router.use(authenticate(config));

  router.get('/permissions', controller.getPermissions);
  router.get(
    '/users',
    requirePermission('users', 'read'),
    validate({ query: listUsersQuerySchema }),
    asyncHandler(controller.listUsers)
  );
  router.get(
    '/invites',
    requirePermission('users', 'read'),
    validate({ query: listUsersQuerySchema }),
    asyncHandler(controller.listInvites)
  );
  router.post(
    '/invites',
    requirePermission('users', 'invite'),
    validate({ body: inviteUserSchema }),
    asyncHandler(controller.createInvite)
  );
  router.patch(
    '/users/:id/role',
    requirePermission('users', 'update_role'),
    validate({ params: userIdParamSchema, body: updateUserRoleSchema }),
    asyncHandler(controller.updateUserRole)
  );
  // F16: deactivating a user revokes all their sessions. Same permission as role changes.
  router.patch(
    '/users/:id/status',
    requirePermission('users', 'update_role'),
    validate({ params: userIdParamSchema, body: updateUserStatusSchema }),
    asyncHandler(controller.setUserStatus)
  );

  return router;
}

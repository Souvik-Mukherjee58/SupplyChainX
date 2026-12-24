// Purpose: HTTP adapter for rbac: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { getRequestId, sendSuccess } from '../../utils/envelope.js';
import {
  inviteUserSchema,
  listUsersQuerySchema,
  updateUserRoleSchema,
  updateUserStatusSchema,
} from './schema.js';
import { createRbacService } from './service.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

/** @typedef {ReturnType<typeof createRbacService>} RbacService */

/**
 * @param {RbacService} rbacService
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleCreateInvite(rbacService, req, res) {
  const body = getValidated(req, 'body', inviteUserSchema);
  const result = await rbacService.createInvite({
    orgId: req.user?.orgId ?? '',
    actorUserId: req.user?.userId ?? '',
    actorRole: req.user?.role ?? 'analyst',
    email: body.email,
    role: body.role,
    requestId: getRequestId(req),
  });
  return sendSuccess(res, result, {}, 201);
}

/**
 * @param {RbacService} rbacService
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleUpdateUserRole(rbacService, req, res) {
  const body = getValidated(req, 'body', updateUserRoleSchema);
  const result = await rbacService.updateUserRole({
    orgId: req.user?.orgId ?? '',
    actorUserId: req.user?.userId ?? '',
    actorRole: req.user?.role ?? 'analyst',
    targetUserId: String(req.params['id'] ?? ''),
    role: body.role,
    requestId: getRequestId(req),
  });
  return sendSuccess(res, result);
}

/**
 * @param {RbacService} rbacService
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleSetUserStatus(rbacService, req, res) {
  const body = getValidated(req, 'body', updateUserStatusSchema);
  const result = await rbacService.setUserStatus({
    orgId: req.user?.orgId ?? '',
    actorUserId: req.user?.userId ?? '',
    actorRole: req.user?.role ?? 'analyst',
    targetUserId: String(req.params['id'] ?? ''),
    isActive: body.isActive,
    requestId: getRequestId(req),
  });
  return sendSuccess(res, result);
}

/**
 * @param {AppConfig} config
 * @param {Parameters<typeof createRbacService>[1]} [deps]
 */
export function createRbacController(config, deps) {
  const rbacService = createRbacService(config, deps);

  return {
    /**
     * @param {AuthenticatedRequest} _req
     * @param {ExpressResponse} res
     */
    getPermissions(_req, res) {
      return sendSuccess(res, rbacService.getPermissionsMatrix());
    },

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async listUsers(req, res) {
      const { page, limit } = getValidated(req, 'query', listUsersQuerySchema);
      const result = await rbacService.listUsers({ orgId: req.user?.orgId ?? '', page, limit });
      return sendSuccess(res, result.items, result.meta);
    },

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async listInvites(req, res) {
      const { page, limit } = getValidated(req, 'query', listUsersQuerySchema);
      const result = await rbacService.listInvites({ orgId: req.user?.orgId ?? '', page, limit });
      return sendSuccess(res, result.items, result.meta);
    },

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    createInvite: (req, res) => handleCreateInvite(rbacService, req, res),

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    updateUserRole: (req, res) => handleUpdateUserRole(rbacService, req, res),

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    setUserStatus: (req, res) => handleSetUserStatus(rbacService, req, res),
  };
}

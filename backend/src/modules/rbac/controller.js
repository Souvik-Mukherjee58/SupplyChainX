import { sendSuccess } from '../../utils/envelope.js';
import { createRbacService } from './service.js';

export function createRbacController(config) {
  const rbacService = createRbacService(config);

  return {
    getPermissions(_req, res) {
      return sendSuccess(res, rbacService.getPermissionsMatrix());
    },

    async listUsers(req, res) {
      const { page, limit } = req.validated.query;
      const result = await rbacService.listUsers({
        orgId: req.user.orgId,
        page,
        limit,
      });
      return sendSuccess(res, result.items, result.meta);
    },

    async listInvites(req, res) {
      const { page, limit } = req.validated.query;
      const result = await rbacService.listInvites({
        orgId: req.user.orgId,
        page,
        limit,
      });
      return sendSuccess(res, result.items, result.meta);
    },

    async createInvite(req, res) {
      const result = await rbacService.createInvite({
        orgId: req.user.orgId,
        actorUserId: req.user.userId,
        actorRole: req.user.role,
        email: req.validated.body.email,
        role: req.validated.body.role,
        requestId: req.id,
      });
      return sendSuccess(res, result, {}, 201);
    },

    async updateUserRole(req, res) {
      const result = await rbacService.updateUserRole({
        orgId: req.user.orgId,
        actorUserId: req.user.userId,
        actorRole: req.user.role,
        targetUserId: req.validated.params.id,
        role: req.validated.body.role,
        requestId: req.id,
      });
      return sendSuccess(res, result);
    },
  };
}

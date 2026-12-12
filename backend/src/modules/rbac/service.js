// @ts-check
import crypto from 'node:crypto';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { authRepository } from '../auth/repository.js';
import { rbacRepository } from './repository.js';
import { PERMISSIONS } from './schema.js';

function hashInviteToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function createRbacService(config) {
  return {
    getPermissionsMatrix() {
      return PERMISSIONS;
    },

    async listUsers({ orgId, page, limit }) {
      const { items, total } = await authRepository.listUsersByOrg({ orgId, page, limit });
      return {
        items: items.map((u) => ({
          id: u._id.toString(),
          orgId: u.orgId.toString(),
          name: u.name,
          email: u.email,
          role: u.role,
          isActive: u.isActive,
          createdAt: u.createdAt,
        })),
        meta: buildPaginationMeta({ page, limit, total }),
      };
    },

    async listInvites({ orgId, page, limit }) {
      const { items, total } = await rbacRepository.findPendingInvitesByOrg({ orgId, page, limit });
      return {
        items,
        meta: buildPaginationMeta({ page, limit, total }),
      };
    },

    async createInvite({ orgId, actorUserId, actorRole, email, role, requestId }) {
      const existingUser = await authRepository.findUserByEmail(email);
      if (existingUser) {
        throw new AppError(409, 'EMAIL_EXISTS', 'A user with this email already exists');
      }

      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = hashInviteToken(rawToken);
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      const invite = await withTransaction(async (session) => {
        const created = await rbacRepository.createInvite(
          {
            orgId,
            email,
            role,
            tokenHash,
            invitedBy: actorUserId,
            expiresAt,
          },
          session
        );

        await auditService.record(
          {
            orgId,
            actorUserId,
            actorRole,
            action: 'user.invite',
            resource: 'users',
            resourceId: created._id,
            details: { email, role },
            requestId,
          },
          session
        );

        return created;
      });

      const invitePath = `/accept-invite?token=${rawToken}`;
      if (config.NODE_ENV === 'development') {
        process.stdout.write(
          `[DEV INVITE] ${email} (${role}) -> ${config.CORS_ORIGIN}${invitePath}\n`
        );
      }

      const inviteDoc = /** @type {any} */ (invite);
      return {
        invite: {
          id: inviteDoc._id.toString(),
          email: inviteDoc.email,
          role: inviteDoc.role,
          expiresAt: inviteDoc.expiresAt,
        },
        ...(config.NODE_ENV !== 'production' ? { inviteToken: rawToken, invitePath } : {}),
      };
    },

    async updateUserRole({ orgId, actorUserId, actorRole, targetUserId, role, requestId }) {
      if (String(actorUserId) === String(targetUserId)) {
        throw new AppError(400, 'SELF_ROLE_CHANGE', 'Users cannot change their own role');
      }

      const updated = /** @type {any} */ (
        await withTransaction(async (session) => {
          const user = await authRepository.updateUserRoleByOrg(
            { userId: targetUserId, orgId, role },
            session
          );
          if (!user) {
            throw new AppError(404, 'NOT_FOUND', 'User not found');
          }

          await auditService.record(
            {
              orgId,
              actorUserId,
              actorRole,
              action: 'user.role_update',
              resource: 'users',
              resourceId: targetUserId,
              details: { role },
              requestId,
            },
            session
          );

          return user;
        })
      );

      return {
        id: updated._id.toString(),
        orgId: updated.orgId.toString(),
        name: updated.name,
        email: updated.email,
        role: updated.role,
        isActive: updated.isActive,
      };
    },
  };
}

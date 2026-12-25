// Purpose: Changing a user's role or status (F16, G2), and telling their live sockets. Deactivation revokes every refresh token the user holds in the same transaction, so all their sessions end; only the access token already issued (15 minutes at most) outlives it.
// @ts-check
import { canGrantRole } from '@supplychainx/shared/domain';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { auditService } from '../audit/service.js';
import { authRepository } from '../auth/repository.js';
import { invalidateTokenState } from '../auth/tokenVersionService.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */

/** @param {UserRole} actorRole @param {UserRole} role */
export function assertCanGrant(actorRole, role) {
  if (!canGrantRole(actorRole, role)) {
    throw new AppError(403, 'ROLE_NOT_GRANTABLE', 'You can only grant roles below your own');
  }
}

/**
 * Whether this actor may change a user who holds `targetRole` (audit-1 F16): only users of a
 * lower role, and never an owner, so one owner cannot demote or deactivate another.
 * @param {UserRole} actorRole
 * @param {UserRole} targetRole
 */
function assertCanManage(actorRole, targetRole) {
  if (targetRole === 'owner' || !canGrantRole(actorRole, targetRole)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      `Role ${actorRole} cannot change the role or status of a ${targetRole}`
    );
  }
}

/**
 * @param {{
 *   orgId: IdLike,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   targetUserId: string,
 *   isActive: boolean,
 *   requestId?: string | null | undefined
 * }} params
 */
async function executeSetUserStatus({
  orgId,
  actorUserId,
  actorRole,
  targetUserId,
  isActive,
  requestId,
}) {
  if (String(actorUserId) === String(targetUserId)) {
    throw new AppError(
      400,
      'SELF_STATUS_CHANGE',
      'Users cannot deactivate or reactivate themselves'
    );
  }
  const updated = await withTransaction(async (session) => {
    const target = await authRepository.findUserByIdAndOrg(targetUserId, orgId);
    if (!target) throw new AppError(404, 'NOT_FOUND', 'User not found');
    // Only over users of a lower role, as for role changes: an owner cannot be deactivated.
    assertCanManage(actorRole, target.role);
    const user = await authRepository.setUserActiveByOrg(
      { userId: targetUserId, orgId, isActive },
      session
    );
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
    const revokedSessions = isActive
      ? 0
      : await authRepository.revokeAllUserTokens({ userId: targetUserId, orgId }, session);
    // G3: access tokens issued before the deactivation stop working on their next use.
    if (!isActive) await authRepository.bumpTokenVersion({ userId: targetUserId, orgId }, session);
    await auditService.recordFor(
      { orgId, actorUserId, actorRole, requestId },
      {
        action: isActive ? 'user.reactivate' : 'user.deactivate',
        resource: 'users',
        resourceId: targetUserId,
        details: { isActive, revokedSessions },
      },
      session
    );
    return user;
  });
  return {
    id: updated._id.toString(),
    orgId: updated.orgId.toString(),
    name: updated.name,
    email: updated.email,
    role: updated.role,
    isActive: updated.isActive,
  };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   targetUserId: string,
 *   role: UserRole,
 *   requestId?: string | null | undefined
 * }} params
 */
async function executeUpdateUserRole({
  orgId,
  actorUserId,
  actorRole,
  targetUserId,
  role,
  requestId,
}) {
  if (String(actorUserId) === String(targetUserId)) {
    throw new AppError(400, 'SELF_ROLE_CHANGE', 'Users cannot change their own role');
  }
  assertCanGrant(actorRole, role);

  const updated = await withTransaction(async (session) => {
    const target = await authRepository.findUserByIdAndOrg(targetUserId, orgId);
    if (!target) throw new AppError(404, 'NOT_FOUND', 'User not found');
    assertCanManage(actorRole, target.role);
    const user = await authRepository.updateUserRoleByOrg(
      { userId: targetUserId, orgId, role },
      session
    );
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
    // G3: a token carrying the old role stops working on its next use; refreshing gets the new.
    await authRepository.bumpTokenVersion({ userId: targetUserId, orgId }, session);

    await auditService.recordFor(
      { orgId, actorUserId, actorRole, requestId },
      {
        action: 'user.role_update',
        resource: 'users',
        resourceId: targetUserId,
        details: { role },
      },
      session
    );
    return user;
  });

  return {
    id: updated._id.toString(),
    orgId: updated.orgId.toString(),
    name: updated.name,
    email: updated.email,
    role: updated.role,
    isActive: updated.isActive,
  };
}

/**
 * Where a user's live sockets are told about a change (G2): a new role, or revoked sessions.
 * @typedef {{ emit: (event:
 *   { kind: 'role_changed', orgId: string, userId: string, role: string }
 *   | { kind: 'sessions_revoked', orgId: string, userId: string }) => Promise<void> }} UserSocketEventsPort
 */

/**
 * Role and status changes; after each commit, the user's open sockets follow (G2).
 * @param {UserSocketEventsPort | null | undefined} userSocketEvents
 */
export function createUserChangeService(userSocketEvents) {
  return {
    /** @param {Parameters<typeof executeUpdateUserRole>[0]} params */
    async updateUserRole(params) {
      const user = await executeUpdateUserRole(params);
      invalidateTokenState(user.id);
      await userSocketEvents?.emit({
        kind: 'role_changed',
        orgId: user.orgId,
        userId: user.id,
        role: user.role,
      });
      return user;
    },
    /** @param {Parameters<typeof executeSetUserStatus>[0]} params */
    async setUserStatus(params) {
      const user = await executeSetUserStatus(params);
      invalidateTokenState(user.id);
      if (!user.isActive) {
        await userSocketEvents?.emit({
          kind: 'sessions_revoked',
          orgId: user.orgId,
          userId: user.id,
        });
      }
      return user;
    },
  };
}

// Purpose: Deactivating and reactivating users (F16). Deactivation revokes every refresh token the user holds in the same transaction, so all their sessions end; only the access token already issued (15 minutes at most) outlives it.
// @ts-check
import { canGrantRole } from '@supplychainx/shared/domain';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { auditService } from '../audit/service.js';
import { authRepository } from '../auth/repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */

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
export async function executeSetUserStatus({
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
    if (!canGrantRole(actorRole, target.role)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        `Role ${actorRole} cannot change the status of a ${target.role}`
      );
    }
    const user = await authRepository.setUserActiveByOrg(
      { userId: targetUserId, orgId, isActive },
      session
    );
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
    const revokedSessions = isActive
      ? 0
      : await authRepository.revokeAllUserTokens({ userId: targetUserId, orgId }, session);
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

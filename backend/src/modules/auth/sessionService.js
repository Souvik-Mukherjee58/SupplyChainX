// Purpose: Ending every session of a user at once ("log out everywhere", G3): all refresh tokens revoked and the token version bumped in one transaction, then the cached token state dropped and open sockets disconnected.
// @ts-check
import { withTransaction } from '../../utils/transactions.js';
import { authRepository } from './repository.js';
import { invalidateTokenState } from './tokenVersionService.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('./passwordResetService.js').UserSocketEventsPort} UserSocketEventsPort */

/**
 * @param {{ userId: IdLike, orgId: IdLike }} user
 * @param {{ userSocketEvents?: UserSocketEventsPort | null | undefined }} [deps]
 * @returns {Promise<{ revokedSessions: number }>}
 */
export async function logoutEverywhere({ userId, orgId }, { userSocketEvents = null } = {}) {
  const revokedSessions = await withTransaction(async (session) => {
    const revoked = await authRepository.revokeAllUserTokens({ userId, orgId }, session);
    await authRepository.bumpTokenVersion({ userId, orgId }, session);
    return revoked;
  });
  invalidateTokenState(userId);
  await userSocketEvents?.emit({
    kind: 'sessions_revoked',
    orgId: String(orgId),
    userId: String(userId),
  });
  return { revokedSessions };
}

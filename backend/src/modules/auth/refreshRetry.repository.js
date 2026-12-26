// Purpose: A2. Org-scoped conditional writes for retrying a refresh whose reply was lost (ADR-055): each matches only while the state it was read in still holds, so concurrent retries cannot fork a family.
// @ts-check
import { RefreshToken } from './model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const refreshRetryRepository = {
  /**
   * @param {{ id: IdLike, orgId: IdLike }} params
   * @param {MongoSession} session
   */
  async findRefreshTokenById({ id, orgId }, session) {
    return RefreshToken.findOne({ _id: id, orgId }, null, { session });
  },

  /**
   * Revoke the successor only if it was never used (still live).
   * @param {{ orgId: IdLike, familyId: string, tokenHash: string }} params
   * @param {MongoSession} session
   */
  async revokeUnusedSuccessor({ orgId, familyId, tokenHash }, session) {
    return RefreshToken.findOneAndUpdate(
      { orgId, familyId, tokenHash, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { returnDocument: 'after', session }
    );
  },

  /**
   * Point the retried token at its new successor, only if it still points at the one just revoked.
   * Its revokedAt (the first rotation) is kept, so a retry never extends the window.
   * @param {{ id: IdLike, orgId: IdLike, fromHash: string, toHash: string }} params
   * @param {MongoSession} session
   */
  async repointRotatedToken({ id, orgId, fromHash, toHash }, session) {
    return RefreshToken.findOneAndUpdate(
      { _id: id, orgId, replacedByTokenHash: fromHash },
      { $set: { replacedByTokenHash: toHash } },
      { returnDocument: 'after', session }
    );
  },
};

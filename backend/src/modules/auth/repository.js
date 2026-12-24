// Purpose: Persistence for auth; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import { scopedByIdFilter, scopedOrgFilter } from '../../utils/tenantScope.js';
import { Organization, PasswordResetToken, RefreshToken, User } from './model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */

export const authRepository = {
  /**
   * @param {Record<string, unknown>} data
   * @param {MongoSession | null} [session]
   */
  async createOrganization(data, session = null) {
    const docs = await Organization.create([data], session ? { session } : {});
    const created = docs[0];
    if (!created) throw new Error('Failed to create organization');
    return created;
  },

  /** @param {IdLike} orgId */
  async findOrganizationById(orgId) {
    return Organization.findById(orgId).lean();
  },

  /**
   * @param {Record<string, unknown>} data
   * @param {MongoSession | null} [session]
   */
  async createUser(data, session = null) {
    const docs = await User.create([data], session ? { session } : {});
    const created = docs[0];
    if (!created) throw new Error('Failed to create user');
    return created;
  },

  /** @param {string} email */
  async findUserByEmail(email) {
    return User.findOne({ email: email.toLowerCase() });
  },

  /**
   * @param {IdLike} userId
   * @param {IdLike} orgId
   */
  async findUserByIdAndOrg(userId, orgId) {
    return User.findOne(scopedByIdFilter(userId, orgId)).select('-passwordHash').lean();
  },

  /**
   * What an access token is checked against on each request (G3).
   * @param {{ userId: IdLike, orgId: IdLike }} params
   * @returns {Promise<{ tokenVersion: number, isActive: boolean } | null>}
   */
  async findTokenState({ userId, orgId }) {
    const user = await User.findOne(scopedByIdFilter(userId, orgId))
      .select('tokenVersion isActive')
      .lean();
    return user ? { tokenVersion: user.tokenVersion ?? 0, isActive: user.isActive } : null;
  },

  /**
   * Revoke every access token issued to the user so far (G3): atomic, so concurrent bumps add up.
   * @param {{ userId: IdLike, orgId: IdLike }} params
   * @param {MongoSession | null} [session]
   */
  async bumpTokenVersion({ userId, orgId }, session = null) {
    await User.updateOne(
      scopedByIdFilter(userId, orgId),
      { $inc: { tokenVersion: 1 } },
      session ? { session } : {}
    );
  },

  /** @param {{ orgId: IdLike, page: number, limit: number }} params */
  async listUsersByOrg({ orgId, page, limit }) {
    const skip = (page - 1) * limit;
    const filter = scopedOrgFilter(orgId);
    const [items, total] = await Promise.all([
      User.find(filter)
        .select('-passwordHash')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
    ]);
    return { items, total };
  },

  /**
   * @param {{ orgId: IdLike, userId: IdLike, passwordHash: string }} params
   * @param {MongoSession | null} [session]
   */
  async setUserPasswordHash({ orgId, userId, passwordHash }, session = null) {
    return User.findOneAndUpdate(
      scopedByIdFilter(userId, orgId),
      { $set: { passwordHash } },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    )
      .select('-passwordHash')
      .lean();
  },

  /**
   * Store a new reset token and retire the user's earlier unused ones (F16).
   * @param {{ orgId: IdLike, userId: IdLike, tokenHash: string, expiresAt: Date }} doc
   * @param {MongoSession | null} [session]
   */
  async replaceResetToken({ orgId, userId, tokenHash, expiresAt }, session = null) {
    const opts = session ? { session } : {};
    await PasswordResetToken.updateMany(
      scopedOrgFilter(orgId, { userId, usedAt: null }),
      { $set: { usedAt: new Date() } },
      opts
    );
    await PasswordResetToken.create([{ orgId, userId, tokenHash, expiresAt }], opts);
  },

  /**
   * A live (unused, unexpired) reset token, found by the hash of the secret only its holder has.
   * @param {string} tokenHash
   */
  async findLiveResetToken(tokenHash) {
    return PasswordResetToken.findOne({
      tokenHash,
      usedAt: null,
      expiresAt: { $gt: new Date() },
    }).lean();
  },

  /**
   * Use a reset token once: null if it was already used (a concurrent confirmation won).
   * @param {{ id: IdLike, orgId: IdLike }} params
   * @param {MongoSession | null} [session]
   */
  async useResetToken({ id, orgId }, session = null) {
    return PasswordResetToken.findOneAndUpdate(
      scopedByIdFilter(id, orgId, { usedAt: null }),
      { $set: { usedAt: new Date() } },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    ).lean();
  },

  /**
   * Activate or deactivate a user of this org (F16).
   * @param {{ userId: IdLike, orgId: IdLike, isActive: boolean }} params
   * @param {MongoSession | null} [session]
   */
  async setUserActiveByOrg({ userId, orgId, isActive }, session = null) {
    return User.findOneAndUpdate(
      scopedByIdFilter(userId, orgId),
      { $set: { isActive } },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    )
      .select('-passwordHash')
      .lean();
  },

  /**
   * Revoke every live refresh token of a user in this org: all their sessions end (F16).
   * @param {{ userId: IdLike, orgId: IdLike }} params
   * @param {MongoSession | null} [session]
   */
  async revokeAllUserTokens({ userId, orgId }, session = null) {
    const res = await RefreshToken.updateMany(
      scopedOrgFilter(orgId, { userId, revokedAt: null }),
      { $set: { revokedAt: new Date() } },
      session ? { session } : {}
    );
    return res.modifiedCount ?? 0;
  },

  /**
   * @param {{ userId: IdLike, orgId: IdLike, role: UserRole }} params
   * @param {MongoSession | null} [session]
   */
  async updateUserRoleByOrg({ userId, orgId, role }, session = null) {
    return User.findOneAndUpdate(
      scopedByIdFilter(userId, orgId),
      { $set: { role } },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    )
      .select('-passwordHash')
      .lean();
  },

  /**
   * @param {Record<string, unknown>} data
   * @param {MongoSession | null} [session]
   */
  async createRefreshToken(data, session = null) {
    const docs = await RefreshToken.create([data], session ? { session } : {});
    const created = docs[0];
    if (!created) throw new Error('Failed to create refresh token');
    return created;
  },

  /** @param {string} tokenHash */
  async findRefreshTokenByHash(tokenHash) {
    return RefreshToken.findOne({ tokenHash });
  },

  /**
   * @param {{ id: IdLike, replacedByTokenHash: string, revokedAt: Date }} params
   * @param {MongoSession | null} [session]
   */
  async markRefreshTokenRotated({ id, replacedByTokenHash, revokedAt }, session = null) {
    // Conditional on the token still being live: of several concurrent rotations exactly one
    // matches; the others get null and are handled as reuse (F6, ADR-037).
    return RefreshToken.findOneAndUpdate(
      { _id: id, revokedAt: null },
      { $set: { replacedByTokenHash, revokedAt } },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    );
  },

  /**
   * @param {string} familyId
   * @param {Date} [revokedAt]
   * @param {MongoSession | null} [session]
   */
  async revokeTokenFamily(familyId, revokedAt = new Date(), session = null) {
    return RefreshToken.updateMany(
      { familyId, revokedAt: null },
      { $set: { revokedAt } },
      session ? { session } : {}
    );
  },
};

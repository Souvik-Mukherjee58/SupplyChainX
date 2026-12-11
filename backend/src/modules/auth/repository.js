import { Organization, RefreshToken, User } from './model.js';

export const authRepository = {
  async createOrganization(data, session = null) {
    const docs = await Organization.create([data], session ? { session } : {});
    return docs[0];
  },

  async findOrganizationById(orgId) {
    return Organization.findById(orgId).lean();
  },

  async createUser(data, session = null) {
    const docs = await User.create([data], session ? { session } : {});
    return docs[0];
  },

  async findUserByEmail(email) {
    return User.findOne({ email: email.toLowerCase() });
  },

  async findUserByIdAndOrg(userId, orgId) {
    return User.findOne({ _id: userId, orgId }).select('-passwordHash').lean();
  },

  async listUsersByOrg({ orgId, page, limit }) {
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      User.find({ orgId })
        .select('-passwordHash')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments({ orgId }),
    ]);
    return { items, total };
  },

  async updateUserRoleByOrg({ userId, orgId, role }, session = null) {
    return User.findOneAndUpdate(
      { _id: userId, orgId },
      { $set: { role } },
      { returnDocument: 'after', session }
    )
      .select('-passwordHash')
      .lean();
  },

  async createRefreshToken(data, session = null) {
    const docs = await RefreshToken.create([data], session ? { session } : {});
    return docs[0];
  },

  async findRefreshTokenByHash(tokenHash) {
    return RefreshToken.findOne({ tokenHash });
  },

  async markRefreshTokenRotated({ id, replacedByTokenHash, revokedAt }, session = null) {
    return RefreshToken.findByIdAndUpdate(
      id,
      { $set: { replacedByTokenHash, revokedAt } },
      { returnDocument: 'after', session }
    );
  },

  async revokeTokenFamily(familyId, revokedAt = new Date(), session = null) {
    return RefreshToken.updateMany(
      { familyId, revokedAt: null },
      { $set: { revokedAt } },
      session ? { session } : {}
    );
  },
};

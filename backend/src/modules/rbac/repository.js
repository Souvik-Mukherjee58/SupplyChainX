// @ts-check
import { Invite } from './model.js';

export const rbacRepository = {
  async createInvite(data, session = null) {
    const docs = await Invite.create([data], session ? { session } : {});
    return docs[0];
  },

  async findInviteByTokenHash(tokenHash) {
    return Invite.findOne({ tokenHash });
  },

  async findPendingInvitesByOrg({ orgId, page, limit }) {
    const filter = { orgId, acceptedAt: null };
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      Invite.find(filter)
        .select('-tokenHash')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Invite.countDocuments(filter),
    ]);
    return { items, total };
  },

  async markInviteAccepted(inviteId, session = null) {
    return Invite.findByIdAndUpdate(
      inviteId,
      { $set: { acceptedAt: new Date() } },
      { returnDocument: 'after', session }
    );
  },
};

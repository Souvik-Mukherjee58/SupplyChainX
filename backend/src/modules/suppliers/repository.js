// Purpose: Persistence for suppliers; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import { Supplier } from './model.js';
import { scopedByIdFilter, scopedOrgFilter } from '../../utils/tenantScope.js';
import { literalMatch } from '../../utils/search.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const supplierRepository = {
  /**
   * @param {Record<string, unknown>} data
   * @param {MongoSession | null} [session]
   */
  async create(data, session = null) {
    const docs = await Supplier.create([data], session ? { session } : {});
    const created = docs[0];
    if (!created) throw new Error('Failed to create supplier');
    return created.toObject();
  },

  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   */
  async findByIdAndOrg(id, orgId, session = null) {
    return Supplier.findOne(scopedByIdFilter(id, orgId), null, session ? { session } : {}).lean();
  },

  /**
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   */
  async findActiveByOrg(orgId, session = null) {
    const query = Supplier.find(scopedOrgFilter(orgId, { isActive: true }));
    if (session) query.session(session);
    return query.lean();
  },

  /**
   * @param {{ orgId: IdLike, page: number, limit: number, search?: string | undefined, category?: string | undefined }} params
   */
  async findPaginated({ orgId, page, limit, search, category }) {
    const filter = scopedOrgFilter(orgId, {
      ...(category ? { category } : {}),
      ...(search
        ? {
            $or: [
              { code: literalMatch(search) },
              { name: literalMatch(search) },
              { 'contact.name': literalMatch(search) },
            ],
          }
        : {}),
    });

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      Supplier.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Supplier.countDocuments(filter),
    ]);
    return { items, total };
  },

  /**
   * @param {string} id
   * @param {IdLike} orgId
   * @param {Record<string, unknown>} updates
   * @param {MongoSession | null} [session]
   */
  async updateByIdAndOrg(id, orgId, updates, session = null) {
    return Supplier.findOneAndUpdate(
      { _id: id, orgId },
      { $set: updates },
      { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
    ).lean();
  },

  /**
   * @param {{ id: IdLike, orgId: IdLike, onTime: boolean }} params
   * @param {MongoSession | null} [session]
   */
  async incrementDeliveryStats({ id, orgId, onTime }, session = null) {
    return Supplier.findOneAndUpdate(
      { _id: id, orgId },
      { $inc: { totalDeliveries: 1, onTimeDeliveries: onTime ? 1 : 0 } },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    ).lean();
  },

  /**
   * @param {{ id: string, orgId: IdLike, document: Record<string, unknown> }} params
   * @param {MongoSession | null} [session]
   */
  async pushDocument({ id, orgId, document }, session = null) {
    return Supplier.findOneAndUpdate(
      { _id: id, orgId },
      { $push: { documents: document } },
      { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
    ).lean();
  },

  /**
   * @param {string} id
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   */
  async deleteByIdAndOrg(id, orgId, session = null) {
    return Supplier.findOneAndDelete(
      scopedByIdFilter(id, orgId),
      session ? { session } : {}
    ).lean();
  },
};

// Purpose: Persistence for products; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import { Product } from './model.js';
import { scopedByIdFilter, scopedOrgFilter } from '../../utils/tenantScope.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const productRepository = {
  /**
   * @param {Record<string, unknown>} data
   * @param {MongoSession | null} [session]
   */
  async create(data, session = null) {
    const docs = await Product.create([data], session ? { session } : {});
    const created = docs[0];
    if (!created) throw new Error('Failed to create product');
    return created.toObject();
  },

  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   */
  async findByIdAndOrg(id, orgId, session = null) {
    return Product.findOne(scopedByIdFilter(id, orgId), null, session ? { session } : {}).lean();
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
              { sku: { $regex: search, $options: 'i' } },
              { name: { $regex: search, $options: 'i' } },
            ],
          }
        : {}),
    });

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      Product.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Product.countDocuments(filter),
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
    return Product.findOneAndUpdate(
      scopedByIdFilter(id, orgId),
      { $set: updates },
      { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
    ).lean();
  },

  /**
   * @param {string} id
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   */
  async deleteByIdAndOrg(id, orgId, session = null) {
    return Product.findOneAndDelete(scopedByIdFilter(id, orgId), session ? { session } : {}).lean();
  },
};

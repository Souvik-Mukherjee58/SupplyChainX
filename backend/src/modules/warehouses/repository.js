// Purpose: Persistence for warehouses; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import { scopedByIdFilter, scopedOrgFilter } from '../../utils/tenantScope.js';
import { Warehouse } from './model.js';
import { literalMatch } from '../../utils/search.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const warehouseRepository = {
  /**
   * @param {Record<string, unknown>} data
   * @param {MongoSession | null} [session]
   */
  async create(data, session = null) {
    const docs = await Warehouse.create([data], session ? { session } : {});
    const created = docs[0];
    if (!created) throw new Error('Failed to create warehouse');
    return created.toObject();
  },

  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   */
  async findByIdAndOrg(id, orgId, session = null) {
    return Warehouse.findOne(scopedByIdFilter(id, orgId), null, session ? { session } : {}).lean();
  },

  /**
   * @param {{ orgId: IdLike, page: number, limit: number, search?: string | undefined }} params
   */
  async findPaginated({ orgId, page, limit, search }) {
    const filter = scopedOrgFilter(
      orgId,
      search
        ? {
            $or: [
              { code: literalMatch(search) },
              { name: literalMatch(search) },
              { 'location.city': literalMatch(search) },
            ],
          }
        : {}
    );

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      Warehouse.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Warehouse.countDocuments(filter),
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
    return Warehouse.findOneAndUpdate(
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
    return Warehouse.findOneAndDelete(
      scopedByIdFilter(id, orgId),
      session ? { session } : {}
    ).lean();
  },
};

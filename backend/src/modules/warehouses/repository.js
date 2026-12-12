// @ts-check
import { Warehouse } from './model.js';

export const warehouseRepository = {
  async create(data, session = null) {
    const docs = await Warehouse.create([data], session ? { session } : {});
    return docs[0].toObject();
  },

  /**
   * @param {string} id
   * @param {string} orgId
   * @param {any} [session]
   */
  async findByIdAndOrg(id, orgId, session = null) {
    return Warehouse.findOne({ _id: id, orgId }, null, session ? { session } : {}).lean();
  },

  async findPaginated({ orgId, page, limit, search }) {
    const filter = { orgId };
    if (search) {
      filter.$or = [
        { code: { $regex: search, $options: 'i' } },
        { name: { $regex: search, $options: 'i' } },
        { 'location.city': { $regex: search, $options: 'i' } },
      ];
    }

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      Warehouse.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Warehouse.countDocuments(filter),
    ]);
    return { items, total };
  },

  async updateByIdAndOrg(id, orgId, updates, session = null) {
    return Warehouse.findOneAndUpdate(
      { _id: id, orgId },
      { $set: updates },
      { returnDocument: 'after', runValidators: true, session }
    ).lean();
  },

  async deleteByIdAndOrg(id, orgId, session = null) {
    return Warehouse.findOneAndDelete({ _id: id, orgId }, { session }).lean();
  },
};

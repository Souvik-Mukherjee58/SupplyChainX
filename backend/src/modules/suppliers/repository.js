// @ts-check
import { Supplier } from './model.js';

export const supplierRepository = {
  async create(data, session = null) {
    const docs = await Supplier.create([data], session ? { session } : {});
    return docs[0].toObject();
  },

  async findByIdAndOrg(id, orgId, session = null) {
    return Supplier.findOne({ _id: id, orgId }, null, session ? { session } : {}).lean();
  },

  async findPaginated({ orgId, page, limit, search, category }) {
    const filter = { orgId };
    if (category) filter.category = category;
    if (search) {
      filter.$or = [
        { code: { $regex: search, $options: 'i' } },
        { name: { $regex: search, $options: 'i' } },
        { 'contact.name': { $regex: search, $options: 'i' } },
      ];
    }

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      Supplier.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Supplier.countDocuments(filter),
    ]);
    return { items, total };
  },

  async updateByIdAndOrg(id, orgId, updates, session = null) {
    return Supplier.findOneAndUpdate(
      { _id: id, orgId },
      { $set: updates },
      { returnDocument: 'after', runValidators: true, session }
    ).lean();
  },

  async incrementDeliveryStats({ id, orgId, onTime }, session = null) {
    return Supplier.findOneAndUpdate(
      { _id: id, orgId },
      { $inc: { totalDeliveries: 1, onTimeDeliveries: onTime ? 1 : 0 } },
      { returnDocument: 'after', session }
    ).lean();
  },

  async pushDocument({ id, orgId, document }, session = null) {
    return Supplier.findOneAndUpdate(
      { _id: id, orgId },
      { $push: { documents: document } },
      { returnDocument: 'after', runValidators: true, session }
    ).lean();
  },

  async deleteByIdAndOrg(id, orgId, session = null) {
    return Supplier.findOneAndDelete({ _id: id, orgId }, { session }).lean();
  },
};

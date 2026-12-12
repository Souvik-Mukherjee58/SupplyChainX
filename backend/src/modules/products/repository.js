// @ts-check
import { Product } from './model.js';

export const productRepository = {
  async create(data, session = null) {
    const docs = await Product.create([data], session ? { session } : {});
    return docs[0].toObject();
  },

  async findByIdAndOrg(id, orgId, session = null) {
    return Product.findOne({ _id: id, orgId }, null, session ? { session } : {}).lean();
  },

  async findPaginated({ orgId, page, limit, search, category }) {
    const filter = { orgId };
    if (category) filter.category = category;
    if (search) {
      filter.$or = [
        { sku: { $regex: search, $options: 'i' } },
        { name: { $regex: search, $options: 'i' } },
      ];
    }

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      Product.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Product.countDocuments(filter),
    ]);
    return { items, total };
  },

  async updateByIdAndOrg(id, orgId, updates, session = null) {
    return Product.findOneAndUpdate(
      { _id: id, orgId },
      { $set: updates },
      { returnDocument: 'after', runValidators: true, session }
    ).lean();
  },

  async deleteByIdAndOrg(id, orgId, session = null) {
    return Product.findOneAndDelete({ _id: id, orgId }, { session }).lean();
  },
};

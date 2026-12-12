// @ts-check
import { AuditLog } from './model.js';

export const auditRepository = {
  async create(entry, session = null) {
    const docs = await AuditLog.create([entry], session ? { session } : {});
    return docs[0];
  },

  async findPaginated({ orgId, page, limit, resource, action }) {
    const filter = { orgId };
    if (resource) filter.resource = resource;
    if (action) filter.action = action;

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AuditLog.countDocuments(filter),
    ]);

    return { items, total };
  },
};

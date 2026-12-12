// @ts-check
import { Shipment } from './model.js';

export const shipmentRepository = {
  async create(data, session) {
    const [doc] = await Shipment.create([data], { session });
    return doc.toObject();
  },

  async findByIdAndOrg(id, orgId, session = null) {
    return Shipment.findOne({ _id: id, orgId }, null, session ? { session } : {}).lean();
  },

  async findByIdPopulated(id, orgId) {
    return Shipment.findOne({ _id: id, orgId })
      .populate('purchaseOrderId', 'poNumber status totalAmountPaise expectedDeliveryDate')
      .populate('supplierId', 'code name leadTimeDays')
      .populate('warehouseId', 'code name location')
      .lean();
  },

  async findPaginated({ orgId, page, limit, status, delayed, purchaseOrderId, supplierId }) {
    const filter = { orgId };
    if (status) filter.status = status;
    if (typeof delayed === 'boolean') filter.delayed = delayed;
    if (purchaseOrderId) filter.purchaseOrderId = purchaseOrderId;
    if (supplierId) filter.supplierId = supplierId;

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      Shipment.find(filter)
        .populate('purchaseOrderId', 'poNumber status expectedDeliveryDate')
        .populate('supplierId', 'code name')
        .populate('warehouseId', 'code name')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Shipment.countDocuments(filter),
    ]);

    return { items, total };
  },

  async pushTrackingUpdate({ id, orgId, version, updates, checkpoint }, session) {
    return Shipment.findOneAndUpdate(
      { _id: id, orgId, version },
      {
        $set: updates,
        $push: { statusHistory: checkpoint },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', session }
    ).lean();
  },

  async updateByIdAndOrg({ id, orgId, updates, version }, session = null) {
    const query = version ? { _id: id, orgId, version } : { _id: id, orgId };
    return Shipment.findOneAndUpdate(
      query,
      { $set: updates, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true, session }
    ).lean();
  },

  async deleteByIdAndOrg(id, orgId, session = null) {
    return Shipment.findOneAndDelete({ _id: id, orgId }, { session }).lean();
  },
};

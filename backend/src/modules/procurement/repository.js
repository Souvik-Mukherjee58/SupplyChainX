// @ts-check
import { GoodsReceipt, PurchaseOrder, Requisition } from './model.js';

export const procurementRepository = {
  async createRequisition(data, session) {
    const docs = await Requisition.create([data], { session });
    return docs[0].toObject();
  },

  async findRequisitionByIdAndOrg(id, orgId, session = null) {
    return Requisition.findOne({ _id: id, orgId }, null, session ? { session } : {}).lean();
  },

  async findRequisitionByIdPopulated(id, orgId) {
    return Requisition.findOne({ _id: id, orgId })
      .populate('warehouseId', 'code name')
      .populate('supplierId', 'code name')
      .populate('requesterId', 'name email role')
      .populate('approverId', 'name email role')
      .lean();
  },

  async findRequisitionsPaginated({ orgId, page, limit, status }) {
    const filter = { orgId };
    if (status) filter.status = status;
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      Requisition.find(filter)
        .populate('warehouseId', 'code name')
        .populate('supplierId', 'code name')
        .populate('requesterId', 'name email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Requisition.countDocuments(filter),
    ]);
    return { items, total };
  },

  async updateRequisitionVersioned(
    { id, orgId, expectedVersion, expectedStatus, updates },
    session
  ) {
    return Requisition.findOneAndUpdate(
      { _id: id, orgId, version: expectedVersion, status: expectedStatus },
      { $set: updates, $inc: { version: 1 } },
      { returnDocument: 'after', session }
    ).lean();
  },

  async createPurchaseOrder(data, session) {
    const docs = await PurchaseOrder.create([data], { session });
    return docs[0].toObject();
  },

  async findPurchaseOrderByIdAndOrg(id, orgId, session = null) {
    return PurchaseOrder.findOne({ _id: id, orgId }, null, session ? { session } : {}).lean();
  },

  async findPurchaseOrderByIdPopulated(id, orgId) {
    return PurchaseOrder.findOne({ _id: id, orgId })
      .populate('warehouseId', 'code name')
      .populate('supplierId', 'code name')
      .populate('requisitionId', 'reqNumber')
      .lean();
  },

  async findPurchaseOrdersPaginated({ orgId, page, limit, status }) {
    const filter = { orgId };
    if (status) filter.status = status;
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      PurchaseOrder.find(filter)
        .populate('warehouseId', 'code name')
        .populate('supplierId', 'code name')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      PurchaseOrder.countDocuments(filter),
    ]);
    return { items, total };
  },

  async updatePurchaseOrderVersioned(
    { id, orgId, expectedVersion, expectedStatus, updates },
    session
  ) {
    return PurchaseOrder.findOneAndUpdate(
      { _id: id, orgId, version: expectedVersion, status: expectedStatus },
      { $set: updates, $inc: { version: 1 } },
      { returnDocument: 'after', session }
    ).lean();
  },

  async createGoodsReceipt(data, session) {
    const docs = await GoodsReceipt.create([data], { session });
    return docs[0].toObject();
  },

  async findGoodsReceiptsByPo({ orgId, purchaseOrderId }) {
    return GoodsReceipt.find({ orgId, purchaseOrderId }).sort({ createdAt: -1 }).lean();
  },
};

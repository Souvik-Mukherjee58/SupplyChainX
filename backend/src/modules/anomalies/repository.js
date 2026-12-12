// @ts-check
import { AnomalyAlert, PredictionLog } from './model.js';

export const anomalyRepository = {
  async createAlert(doc, session = null) {
    const [created] = await AnomalyAlert.create([doc], session ? { session } : undefined);
    return created.toObject();
  },

  async findAlertByIdAndOrg(id, orgId, session = null) {
    return AnomalyAlert.findOne({ _id: id, orgId }, null, session ? { session } : {}).lean();
  },

  async findAlertByIdPopulated(id, orgId) {
    return AnomalyAlert.findOne({ _id: id, orgId })
      .populate('productId', 'sku name unit')
      .populate('warehouseId', 'code name')
      .populate('movementId', 'type quantityDelta balanceAfter createdAt')
      .lean();
  },

  async findAlertsPaginated({ orgId, page, limit, status, severity, productId, warehouseId }) {
    const filter = { orgId };
    if (status) filter.status = status;
    if (severity) filter.severity = severity;
    if (productId) filter.productId = productId;
    if (warehouseId) filter.warehouseId = warehouseId;

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      AnomalyAlert.find(filter)
        .populate('productId', 'sku name unit')
        .populate('warehouseId', 'code name')
        .populate('movementId', 'type quantityDelta balanceAfter createdAt')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      AnomalyAlert.countDocuments(filter),
    ]);
    return { items, total };
  },

  async acknowledgeByIdAndOrg(id, orgId, { userId, notes }, session = null) {
    return AnomalyAlert.findOneAndUpdate(
      { _id: id, orgId },
      {
        $set: {
          status: 'ACKNOWLEDGED',
          acknowledgedBy: userId,
          acknowledgedAt: new Date(),
          ...(notes ? { notes } : {}),
        },
      },
      { returnDocument: 'after', session }
    ).lean();
  },

  async createPredictionLog(doc, session = null) {
    const [created] = await PredictionLog.create([doc], session ? { session } : undefined);
    return created.toObject();
  },

  async findPredictionsPaginated({ orgId, page, limit, modelName }) {
    const filter = { orgId };
    if (modelName) filter.modelName = modelName;
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      PredictionLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      PredictionLog.countDocuments(filter),
    ]);
    return { items, total };
  },
};

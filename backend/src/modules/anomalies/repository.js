// Purpose: Persistence for anomalies; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import { AnomalyAlert, PredictionLog } from './model.js';
import { scopedByIdFilter, scopedOrgFilter } from '../../utils/tenantScope.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const anomalyRepository = {
  /**
   * @param {Record<string, unknown>} doc
   * @param {MongoSession | null} [session]
   */
  async createAlert(doc, session = null) {
    const [created] = await AnomalyAlert.create([doc], session ? { session } : undefined);
    if (!created) throw new Error('Failed to create anomaly alert');
    return created.toObject();
  },

  /**
   * @param {{ orgId: IdLike, movementId: IdLike }} params
   * @param {MongoSession | null} [session]
   */
  async findAlertByMovement({ orgId, movementId }, session = null) {
    return AnomalyAlert.findOne(
      scopedOrgFilter(orgId, { movementId }),
      null,
      session ? { session } : {}
    ).lean();
  },

  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   */
  async findAlertByIdAndOrg(id, orgId, session = null) {
    return AnomalyAlert.findOne(
      scopedByIdFilter(id, orgId),
      null,
      session ? { session } : {}
    ).lean();
  },

  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   */
  async findAlertByIdPopulated(id, orgId) {
    return AnomalyAlert.findOne(scopedByIdFilter(id, orgId))
      .populate('productId', 'sku name unit')
      .populate('warehouseId', 'code name')
      .populate('movementId', 'type quantityDelta balanceAfter createdAt')
      .lean();
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   page: number,
   *   limit: number,
   *   status?: string | undefined,
   *   severity?: string | undefined,
   *   productId?: string | undefined,
   *   warehouseId?: string | undefined
   * }} params
   */
  async findAlertsPaginated({ orgId, page, limit, status, severity, productId, warehouseId }) {
    const filter = scopedOrgFilter(orgId, {
      ...(status ? { status } : {}),
      ...(severity ? { severity } : {}),
      ...(productId ? { productId } : {}),
      ...(warehouseId ? { warehouseId } : {}),
    });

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

  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   * @param {{ userId: IdLike, notes?: string | undefined }} updates
   * @param {MongoSession | null} [session]
   */
  async acknowledgeByIdAndOrg(id, orgId, { userId, notes }, session = null) {
    // F20: only an OPEN alert is acknowledged, so the first acknowledgement is kept.
    return AnomalyAlert.findOneAndUpdate(
      { _id: id, orgId, status: 'OPEN' },
      {
        $set: {
          status: 'ACKNOWLEDGED',
          acknowledgedBy: userId,
          acknowledgedAt: new Date(),
          ...(notes ? { notes } : {}),
        },
      },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    ).lean();
  },

  /**
   * Resolve an OPEN or ACKNOWLEDGED alert (F20); null when it is missing or already resolved.
   * @param {IdLike} id
   * @param {IdLike} orgId
   * @param {{ userId: IdLike, notes?: string | undefined }} updates
   * @param {MongoSession | null} [session]
   */
  async resolveByIdAndOrg(id, orgId, { userId, notes }, session = null) {
    return AnomalyAlert.findOneAndUpdate(
      { _id: id, orgId, status: { $ne: 'RESOLVED' } },
      {
        $set: {
          status: 'RESOLVED',
          resolvedBy: userId,
          resolvedAt: new Date(),
          ...(notes ? { notes } : {}),
        },
      },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    ).lean();
  },

  /**
   * @param {Record<string, unknown>} doc
   * @param {MongoSession | null} [session]
   */
  async createPredictionLog(doc, session = null) {
    const [created] = await PredictionLog.create([doc], session ? { session } : undefined);
    if (!created) throw new Error('Failed to create prediction log');
    return created.toObject();
  },

  /**
   * Whether a demand forecast with these inputs was logged since `since` (F28).
   * @param {{ orgId: IdLike, inputsHash: string, since: Date }} params
   */
  async hasRecentPredictionLog({ orgId, inputsHash, since }) {
    const found = await PredictionLog.exists(
      scopedOrgFilter(orgId, {
        modelName: 'demand_forecast',
        createdAt: { $gte: since },
        inputsHash,
      })
    );
    return Boolean(found);
  },

  /**
   * @param {{ orgId: IdLike, modelName: string, entityType: string, entityId: string, output?: Record<string, unknown> }} params
   */
  async findLatestPredictionLog({ orgId, modelName, entityType, entityId, output = {} }) {
    // F18: `output` narrows the match to logs of the same request (e.g. warehouse and horizon).
    const outputMatch = Object.fromEntries(
      Object.entries(output).map(([key, value]) => [`output.${key}`, value])
    );
    return PredictionLog.findOne(
      scopedOrgFilter(orgId, { modelName, entityType, entityId, ...outputMatch })
    )
      .sort({ createdAt: -1 })
      .lean();
  },

  /**
   * @param {{ orgId: IdLike, entityId: string, delayed: boolean, evaluatedAt?: Date }} params
   * @param {MongoSession | null} [session]
   */
  async markDelayPredictionOutcomes(
    { orgId, entityId, delayed, evaluatedAt = new Date() },
    session = null
  ) {
    return PredictionLog.updateMany(
      scopedOrgFilter(orgId, { modelName: 'delivery_delay', entityType: 'shipment', entityId }),
      { $set: { actualOutcome: { delayed }, evaluatedAt } },
      session ? { session } : undefined
    );
  },

  /**
   * @param {{ orgId: IdLike, page: number, limit: number, modelName?: string | undefined }} params
   */
  async findPredictionsPaginated({ orgId, page, limit, modelName }) {
    const filter = scopedOrgFilter(orgId, modelName ? { modelName } : {});
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      PredictionLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      PredictionLog.countDocuments(filter),
    ]);
    return { items, total };
  },
};

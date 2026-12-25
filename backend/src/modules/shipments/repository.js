// Purpose: Persistence for shipments; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import { FINAL_SHIPMENT_STATUSES } from '@supplychainx/shared/domain';
import { Shipment } from './model.js';
import { PREDICTION_FRESH_MS } from './delayPredictionDedup.js';
import { scopedByIdFilter, scopedOrgFilter } from '../../utils/tenantScope.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const shipmentRepository = {
  /**
   * @param {Record<string, unknown>} data
   * @param {MongoSession | null} [session]
   */
  async create(data, session) {
    const [doc] = await Shipment.create([data], session ? { session } : {});
    if (!doc) throw new Error('Failed to create shipment');
    return doc.toObject();
  },

  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   */
  async findByIdAndOrg(id, orgId, session = null) {
    return Shipment.findOne(scopedByIdFilter(id, orgId), null, session ? { session } : {}).lean();
  },

  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   */
  async findByIdPopulated(id, orgId) {
    return Shipment.findOne({ _id: id, orgId })
      .populate('purchaseOrderId', 'poNumber status totalAmountPaise expectedDeliveryDate')
      .populate('supplierId', 'code name leadTimeDays')
      .populate('warehouseId', 'code name location')
      .lean();
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   page: number,
   *   limit: number,
   *   status?: string | undefined,
   *   delayed?: boolean | undefined,
   *   purchaseOrderId?: string | undefined,
   *   supplierId?: string | undefined
   * }} params
   */
  async findPaginated({ orgId, page, limit, status, delayed, purchaseOrderId, supplierId }) {
    const filter = scopedOrgFilter(orgId, {
      ...(status ? { status } : {}),
      ...(typeof delayed === 'boolean' ? { delayed } : {}),
      ...(purchaseOrderId ? { purchaseOrderId } : {}),
      ...(supplierId ? { supplierId } : {}),
    });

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

  /**
   * @param {{
   *   id: IdLike,
   *   orgId: IdLike,
   *   version: number,
   *   updates: Record<string, unknown>,
   *   checkpoint: Record<string, unknown>
   * }} params
   * @param {MongoSession | null} [session]
   */
  async pushTrackingUpdate({ id, orgId, version, updates, checkpoint }, session) {
    return Shipment.findOneAndUpdate(
      { _id: id, orgId, version },
      {
        $set: updates,
        $push: { statusHistory: checkpoint },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    ).lean();
  },

  /**
   * @param {{
   *   id: IdLike,
   *   orgId: IdLike,
   *   updates: Record<string, unknown>,
   *   version: number
   * }} params
   * @param {MongoSession | null} [session]
   */
  async updateByIdAndOrg({ id, orgId, updates, version }, session = null) {
    const query = { _id: id, orgId, version };
    return Shipment.findOneAndUpdate(
      query,
      { $set: updates, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
    ).lean();
  },

  /**
   * @param {{ shipmentId: IdLike, orgId: IdLike, prediction: Record<string, unknown> }} params
   * @param {MongoSession | null} [session]
   */
  async updateLatestDelayPrediction({ shipmentId, orgId, prediction }, session = null) {
    // A6: not over a fresh prediction from the same inputs; the caller treats no match as a
    // duplicate. Inside a transaction a concurrent identical prediction conflicts on this write.
    const res = await Shipment.updateOne(
      {
        ...scopedByIdFilter(shipmentId, orgId),
        $nor: [
          {
            'latestDelayPrediction.inputsHash': prediction['inputsHash'],
            'latestDelayPrediction.predictedAt': {
              $gt: new Date(Date.now() - PREDICTION_FRESH_MS),
            },
          },
        ],
      },
      { $set: { latestDelayPrediction: prediction } },
      session ? { session } : undefined
    );
    return res.matchedCount === 1;
  },

  /**
   * Whether a purchase order has any shipment: its deliveries are then counted per shipment, not
   * on receipt (audit A5).
   * @param {{ orgId: IdLike, purchaseOrderId: IdLike }} params
   * @param {{ active?: boolean, delivered?: boolean, excludeCancelled?: boolean }} [options]
   *   active: still on its way (M2); delivered: DELIVERED (K5); excludeCancelled: any but a
   *   cancelled one (K6)
   * @param {MongoSession | null} [session]
   */
  async existsForPurchaseOrder(
    { orgId, purchaseOrderId },
    { active = false, delivered = false, excludeCancelled = false } = {},
    session = null
  ) {
    /** @type {Record<string, unknown>} */
    let status = {};
    if (active) status = { status: { $nin: [...FINAL_SHIPMENT_STATUSES] } };
    else if (delivered) status = { status: 'DELIVERED' };
    else if (excludeCancelled) status = { status: { $ne: 'CANCELLED' } };
    const query = Shipment.exists(scopedOrgFilter(orgId, { purchaseOrderId, ...status }));
    if (session) query.session(session);
    return Boolean(await query);
  },

  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   */
  async deleteByIdAndOrg(id, orgId, session = null) {
    return Shipment.findOneAndDelete(
      scopedByIdFilter(id, orgId),
      session ? { session } : {}
    ).lean();
  },
};

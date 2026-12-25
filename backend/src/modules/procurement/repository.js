// Purpose: Persistence for procurement; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import { GoodsReceipt, PurchaseOrder, Requisition } from './model.js';
import { scopedByIdFilter, scopedOrgFilter } from '../../utils/tenantScope.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const procurementRepository = {
  /**
   * @param {Record<string, unknown>} data
   * @param {MongoSession | null} [session]
   */
  async createRequisition(data, session) {
    const docs = await Requisition.create([data], session ? { session } : {});
    const created = docs[0];
    if (!created) throw new Error('Failed to create requisition');
    return created.toObject();
  },

  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   */
  async findRequisitionByIdAndOrg(id, orgId, session = null) {
    return Requisition.findOne(
      scopedByIdFilter(id, orgId),
      null,
      session ? { session } : {}
    ).lean();
  },

  /**
   * @param {{ orgId: IdLike, warehouseId: IdLike, productId: IdLike }} params
   * @param {MongoSession | null} [session]
   */
  async findOpenAutoReorder({ orgId, warehouseId, productId }, session = null) {
    const query = Requisition.findOne(
      scopedOrgFilter(orgId, {
        warehouseId,
        source: 'auto_reorder',
        status: { $in: ['DRAFT', 'SUBMITTED'] },
        'items.productId': productId,
      })
    );
    if (session) query.session(session);
    return query.lean();
  },

  /**
   * Suppliers that have supplied this product before: any purchase order with it on a line (F4).
   * Backed by the index { orgId, 'items.productId', createdAt }.
   * @param {{ orgId: IdLike, productId: IdLike }} params
   * @param {MongoSession | null} [session]
   */
  async findSupplierIdsForProduct({ orgId, productId }, session = null) {
    const query = PurchaseOrder.find(scopedOrgFilter(orgId, { 'items.productId': productId }));
    if (session) query.session(session);
    return query.distinct('supplierId');
  },

  /**
   * @param {{ orgId: IdLike, sourceEventKey: string }} params
   * @param {MongoSession | null} [session]
   */
  async findRequisitionBySourceEventKey({ orgId, sourceEventKey }, session = null) {
    const query = Requisition.findOne(scopedOrgFilter(orgId, { sourceEventKey }));
    if (session) query.session(session);
    return query.lean();
  },

  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   */
  async findRequisitionByIdPopulated(id, orgId) {
    return Requisition.findOne({ _id: id, orgId })
      .populate('warehouseId', 'code name')
      .populate('supplierId', 'code name')
      .populate('requesterId', 'name email role')
      .populate('approverId', 'name email role')
      .lean();
  },

  /**
   * @param {{ orgId: IdLike, page: number, limit: number, status?: string | undefined }} params
   */
  async findRequisitionsPaginated({ orgId, page, limit, status }) {
    const filter = scopedOrgFilter(orgId, status ? { status } : {});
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

  /**
   * @param {{
   *   id: IdLike,
   *   orgId: IdLike,
   *   expectedVersion: number,
   *   expectedStatus: string,
   *   updates: Record<string, unknown>
   * }} params
   * @param {MongoSession | null} [session]
   */
  async updateRequisitionVersioned(
    { id, orgId, expectedVersion, expectedStatus, updates },
    session
  ) {
    /** @type {Record<string, unknown>} */
    const filter = { _id: id, orgId, version: expectedVersion, status: expectedStatus };
    const query = Requisition.findOneAndUpdate(
      filter,
      { $set: updates, $inc: { version: 1 } },
      { returnDocument: 'after' }
    );
    if (session) query.session(session);
    return query.lean();
  },

  /**
   * @param {Record<string, unknown>} data
   * @param {MongoSession | null} [session]
   */
  async createPurchaseOrder(data, session) {
    const docs = await PurchaseOrder.create([data], session ? { session } : {});
    const created = docs[0];
    if (!created) throw new Error('Failed to create purchase order');
    return created.toObject();
  },

  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   */
  async findPurchaseOrderByIdAndOrg(id, orgId, session = null) {
    return PurchaseOrder.findOne({ _id: id, orgId }, null, session ? { session } : {}).lean();
  },

  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   */
  async findPurchaseOrderByIdPopulated(id, orgId) {
    return PurchaseOrder.findOne({ _id: id, orgId })
      .populate('warehouseId', 'code name')
      .populate('supplierId', 'code name')
      .populate('requisitionId', 'reqNumber')
      .lean();
  },

  /**
   * @param {{ orgId: IdLike, page: number, limit: number, status?: string | undefined }} params
   */
  async findPurchaseOrdersPaginated({ orgId, page, limit, status }) {
    const filter = scopedOrgFilter(orgId, status ? { status } : {});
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

  /**
   * @param {{
   *   id: IdLike,
   *   orgId: IdLike,
   *   expectedVersion: number,
   *   expectedStatus: string,
   *   updates: Record<string, unknown>
   * }} params
   * @param {MongoSession | null} [session]
   */
  async updatePurchaseOrderVersioned(
    { id, orgId, expectedVersion, expectedStatus, updates },
    session
  ) {
    /** @type {Record<string, unknown>} */
    const filter = { _id: id, orgId, version: expectedVersion, status: expectedStatus };
    const query = PurchaseOrder.findOneAndUpdate(
      filter,
      { $set: updates, $inc: { version: 1 } },
      { returnDocument: 'after' }
    );
    if (session) query.session(session);
    return query.lean();
  },

  /**
   * Record that a PO's delivery is counted in the supplier's stats (F9). Returns whether this
   * call set it, so the caller counts the delivery only once.
   * @param {{ id: IdLike, orgId: IdLike }} params
   * @param {MongoSession | null} [session]
   */
  async markDeliveryCounted({ id, orgId }, session = null) {
    const res = await PurchaseOrder.updateOne(
      { _id: id, orgId, deliveryCounted: { $ne: true } },
      { $set: { deliveryCounted: true } },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  },

  /**
   * @param {Record<string, unknown>} data
   * @param {MongoSession | null} [session]
   */
  async createGoodsReceipt(data, session) {
    const docs = await GoodsReceipt.create([data], session ? { session } : {});
    const created = docs[0];
    if (!created) throw new Error('Failed to create goods receipt');
    return created.toObject();
  },

  /**
   * @param {{ orgId: IdLike, purchaseOrderId: IdLike }} params
   */
  async findGoodsReceiptsByPo({ orgId, purchaseOrderId }) {
    return GoodsReceipt.find({ orgId, purchaseOrderId }).sort({ createdAt: -1 }).lean();
  },
};

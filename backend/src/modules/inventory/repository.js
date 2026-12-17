// Purpose: Persistence for inventory; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import mongoose from 'mongoose';
import { InventoryBalance, StockMovement } from './model.js';
import { scopedByIdFilter, scopedOrgFilter } from '../../utils/tenantScope.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/entities.js').InventoryBalanceEntity} InventoryBalanceEntity */

/**
 * @param {{
 *   orgId: IdLike,
 *   warehouseId?: IdLike | undefined,
 *   productId?: IdLike | undefined,
 *   asObjectId?: boolean
 * }} params
 * @returns {Record<string, unknown>}
 */
function buildBalanceFilter({ orgId, warehouseId, productId, asObjectId = false }) {
  /** @param {IdLike} v */
  const cast = (v) => (asObjectId ? new mongoose.Types.ObjectId(String(v)) : v);
  return scopedOrgFilter(cast(orgId), {
    ...(warehouseId ? { warehouseId: cast(warehouseId) } : {}),
    ...(productId ? { productId: cast(productId) } : {}),
  });
}

/**
 * @param {{ filter: Record<string, unknown>, orgObjId: mongoose.Types.ObjectId, skip: number, limit: number }} params
 * @returns {Promise<{ items: InventoryBalanceEntity[], total: number }>}
 */
async function aggregateLowStockBalances({ filter, orgObjId, skip, limit }) {
  const rows = await InventoryBalance.aggregate([
    // orgId is restated so the pipeline is scoped on its own, not only through the caller's filter.
    { $match: { ...filter, orgId: orgObjId } },
    { $lookup: { from: 'products', localField: 'productId', foreignField: '_id', as: 'product' } },
    { $unwind: '$product' },
    { $match: { 'product.orgId': orgObjId } },
    { $match: { $expr: { $lte: ['$quantity', { $ifNull: ['$product.reorderPoint', 0] }] } } },
    {
      $lookup: {
        from: 'warehouses',
        localField: 'warehouseId',
        foreignField: '_id',
        as: 'warehouse',
      },
    },
    { $unwind: '$warehouse' },
    { $sort: { updatedAt: -1 } },
    {
      $facet: {
        items: [
          { $skip: skip },
          { $limit: limit },
          {
            $project: {
              _id: 1,
              orgId: 1,
              quantity: 1,
              totalValuePaise: 1,
              avgCostPaise: 1,
              updatedAt: 1,
              productId: {
                _id: '$product._id',
                sku: '$product.sku',
                name: '$product.name',
                unit: '$product.unit',
                reorderPoint: '$product.reorderPoint',
                safetyStock: '$product.safetyStock',
                unitCostPaise: '$product.unitCostPaise',
              },
              warehouseId: {
                _id: '$warehouse._id',
                code: '$warehouse.code',
                name: '$warehouse.name',
              },
            },
          },
        ],
        total: [{ $count: 'count' }],
      },
    },
  ]);
  const first = rows[0] || { items: [], total: [] };
  return { items: first.items, total: first.total[0]?.count || 0 };
}

export const inventoryRepository = {
  /**
   * @param {IdLike} id
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   */
  async findMovementByIdAndOrg(id, orgId, session = null) {
    const query = StockMovement.findOne(scopedByIdFilter(id, orgId));
    if (session) query.session(session);
    return query.lean();
  },

  /**
   * @param {{ orgId: IdLike, productId: IdLike, excludeMovementId: IdLike, limit?: number }} params
   * @param {MongoSession | null} [session]
   */
  async findRecentMovementsByProduct(
    { orgId, productId, excludeMovementId, limit = 50 },
    session = null
  ) {
    const query = StockMovement.find(
      scopedOrgFilter(orgId, { productId, _id: { $ne: excludeMovementId } })
    )
      .sort({ createdAt: -1 })
      .limit(limit);
    if (session) query.session(session);
    return query.lean();
  },

  /**
   * @param {{ orgId: IdLike, productId: IdLike, warehouseId: IdLike }} keys
   * @param {MongoSession | null} [session]
   */
  async findOrCreateBalance({ orgId, productId, warehouseId }, session) {
    return InventoryBalance.findOneAndUpdate(
      { orgId, productId, warehouseId },
      { $setOnInsert: { quantity: 0, totalValuePaise: 0, avgCostPaise: 0 } },
      { upsert: true, returnDocument: 'after', ...(session ? { session } : {}) }
    );
  },

  /**
   * @param {import('mongoose').Document} balanceDoc
   * @param {MongoSession | null} [session]
   */
  async saveBalance(balanceDoc, session) {
    return balanceDoc.save(session ? { session } : undefined);
  },

  /**
   * @param {Record<string, unknown>} data
   * @param {MongoSession | null} [session]
   */
  async createMovement(data, session) {
    const docs = await StockMovement.create([data], session ? { session } : {});
    const created = docs[0];
    if (!created) throw new Error('Failed to create stock movement');
    return created.toObject();
  },

  /**
   * @param {{ orgId: IdLike, warehouseId?: IdLike | undefined, productId?: IdLike | undefined }} params
   */
  async findBalances({ orgId, warehouseId, productId }) {
    const filter = buildBalanceFilter({ orgId, warehouseId, productId });
    return InventoryBalance.find(filter)
      .populate('productId', 'sku name unit reorderPoint safetyStock unitCostPaise')
      .populate('warehouseId', 'code name')
      .sort({ updatedAt: -1 })
      .lean();
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   page: number,
   *   limit: number,
   *   warehouseId?: IdLike | undefined,
   *   productId?: IdLike | undefined,
   *   lowStockOnly?: boolean | undefined
   * }} params
   */
  async findBalancesPaginated({ orgId, page, limit, warehouseId, productId, lowStockOnly }) {
    const skip = (page - 1) * limit;
    if (lowStockOnly) {
      const orgObjId = new mongoose.Types.ObjectId(String(orgId));
      const aggFilter = buildBalanceFilter({ orgId, warehouseId, productId, asObjectId: true });
      return aggregateLowStockBalances({ filter: aggFilter, orgObjId, skip, limit });
    }

    const filter = buildBalanceFilter({ orgId, warehouseId, productId });
    const [items, total] = await Promise.all([
      InventoryBalance.find(filter)
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('productId', 'sku name unit reorderPoint safetyStock unitCostPaise')
        .populate('warehouseId', 'code name')
        .lean(),
      InventoryBalance.countDocuments(filter),
    ]);
    return { items, total };
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   page: number,
   *   limit: number,
   *   warehouseId?: IdLike | undefined,
   *   productId?: IdLike | undefined,
   *   type?: string | undefined
   * }} params
   */
  async findMovementsPaginated({ orgId, page, limit, warehouseId, productId, type }) {
    const filter = scopedOrgFilter(orgId, {
      ...(warehouseId ? { $or: [{ warehouseId }, { destinationWarehouseId: warehouseId }] } : {}),
      ...(productId ? { productId } : {}),
      ...(type ? { type } : {}),
    });

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      StockMovement.find(filter)
        .populate('productId', 'sku name unit')
        .populate('warehouseId', 'code name')
        .populate('destinationWarehouseId', 'code name')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      StockMovement.countDocuments(filter),
    ]);
    return { items, total };
  },
};

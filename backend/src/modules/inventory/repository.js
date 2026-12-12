// @ts-check
import { InventoryBalance, StockMovement } from './model.js';

export const inventoryRepository = {
  async findOrCreateBalance({ orgId, productId, warehouseId }, session) {
    let balance = await InventoryBalance.findOne({ orgId, productId, warehouseId }, null, {
      session,
    });
    if (!balance) {
      const created = await InventoryBalance.create(
        [{ orgId, productId, warehouseId, quantity: 0, totalValuePaise: 0, avgCostPaise: 0 }],
        { session }
      );
      balance = created[0];
    }
    return balance;
  },

  async saveBalance(balanceDoc, session) {
    return balanceDoc.save({ session });
  },

  async createMovement(data, session) {
    const docs = await StockMovement.create([data], { session });
    return docs[0].toObject();
  },

  async findBalances({ orgId, warehouseId, productId }) {
    const filter = { orgId };
    if (warehouseId) filter.warehouseId = warehouseId;
    if (productId) filter.productId = productId;

    return InventoryBalance.find(filter)
      .populate('productId', 'sku name unit reorderPoint safetyStock unitCostPaise')
      .populate('warehouseId', 'code name')
      .sort({ updatedAt: -1 })
      .lean();
  },

  async findMovementsPaginated({ orgId, page, limit, warehouseId, productId, type }) {
    const filter = { orgId };
    if (warehouseId) {
      filter.$or = [{ warehouseId }, { destinationWarehouseId: warehouseId }];
    }
    if (productId) filter.productId = productId;
    if (type) filter.type = type;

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

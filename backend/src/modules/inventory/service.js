// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { OutboxEvent } from '../../queues/models.js';
import { auditService } from '../audit/service.js';
import { productRepository } from '../products/repository.js';
import { warehouseRepository } from '../warehouses/repository.js';
import { inventoryRepository } from './repository.js';

/**
 * @param {number} totalValuePaise
 * @param {number} quantity
 */
export function computeAvgCostPaise(totalValuePaise, quantity) {
  if (quantity <= 0) return 0;
  return Number((BigInt(totalValuePaise) * 2n + BigInt(quantity)) / (2n * BigInt(quantity)));
}

/**
 * @param {number} totalValuePaise
 * @param {number} qtyToIssue
 * @param {number} currentQty
 */
export function computeProportionalValuePaise(totalValuePaise, qtyToIssue, currentQty) {
  if (qtyToIssue <= 0 || currentQty <= 0) return 0;
  if (qtyToIssue >= currentQty) return totalValuePaise;
  return Number((BigInt(totalValuePaise) * BigInt(qtyToIssue)) / BigInt(currentQty));
}

function applyReceipt(sourceBalance, product, data) {
  const quantityDelta = data.quantity;
  const unitCostPaise = data.unitCostPaise ?? product.unitCostPaise;
  const totalCostPaise = quantityDelta * unitCostPaise;
  sourceBalance.quantity += quantityDelta;
  sourceBalance.totalValuePaise += totalCostPaise;
  sourceBalance.avgCostPaise = computeAvgCostPaise(
    sourceBalance.totalValuePaise,
    sourceBalance.quantity
  );
  return { quantityDelta, unitCostPaise, totalCostPaise, destinationBalance: null };
}

function applyOutbound(sourceBalance, qty, label) {
  if (sourceBalance.quantity < qty) {
    throw new AppError(400, 'INSUFFICIENT_STOCK', `Insufficient stock for ${label}`);
  }
  const totalCostPaise = computeProportionalValuePaise(
    sourceBalance.totalValuePaise,
    qty,
    sourceBalance.quantity
  );
  const unitCostPaise = sourceBalance.avgCostPaise || computeAvgCostPaise(totalCostPaise, qty);
  sourceBalance.quantity -= qty;
  sourceBalance.totalValuePaise -= totalCostPaise;
  sourceBalance.avgCostPaise = computeAvgCostPaise(
    sourceBalance.totalValuePaise,
    sourceBalance.quantity
  );
  return { quantityDelta: -qty, unitCostPaise, totalCostPaise };
}

async function applyTransfer({ orgId, sourceBalance, product, data, session }) {
  const destWarehouse = await warehouseRepository.findByIdAndOrg(
    data.destinationWarehouseId,
    orgId,
    session
  );
  if (!destWarehouse) {
    throw new AppError(404, 'NOT_FOUND', 'Destination warehouse not found');
  }
  const outbound = applyOutbound(sourceBalance, data.quantity, 'transfer');
  const destinationBalance = await inventoryRepository.findOrCreateBalance(
    { orgId, productId: product._id, warehouseId: destWarehouse._id },
    session
  );
  destinationBalance.quantity += data.quantity;
  destinationBalance.totalValuePaise += outbound.totalCostPaise;
  destinationBalance.avgCostPaise = computeAvgCostPaise(
    destinationBalance.totalValuePaise,
    destinationBalance.quantity
  );
  await inventoryRepository.saveBalance(destinationBalance, session);
  return { ...outbound, destinationBalance };
}

function applyAdjustment(sourceBalance, product, data) {
  if (data.quantityDelta > 0) {
    const unitCostPaise =
      data.unitCostPaise ??
      (sourceBalance.quantity > 0 ? sourceBalance.avgCostPaise : product.unitCostPaise);
    return applyReceipt(sourceBalance, product, { quantity: data.quantityDelta, unitCostPaise });
  }
  const res = applyOutbound(sourceBalance, Math.abs(data.quantityDelta), 'adjustment');
  return { ...res, quantityDelta: data.quantityDelta, destinationBalance: null };
}

async function applyMovementDelta({ orgId, sourceBalance, product, data, session }) {
  if (data.type === 'receipt') return applyReceipt(sourceBalance, product, data);
  if (data.type === 'issue')
    return { ...applyOutbound(sourceBalance, data.quantity, 'issue'), destinationBalance: null };
  if (data.type === 'transfer')
    return applyTransfer({ orgId, sourceBalance, product, data, session });
  return applyAdjustment(sourceBalance, product, data);
}

async function emitMovementOutbox({
  orgId,
  movement,
  product,
  warehouse,
  sourceBalance,
  quantityDelta,
  requestId = null,
  session,
}) {
  const outboxEvents = [];
  const [anomalyOutbox] = await OutboxEvent.create(
    [
      {
        orgId,
        eventType: 'inventory.anomaly_check',
        eventKey: `anomaly_check:${movement._id.toString()}`,
        requestId: requestId ? String(requestId) : null,
        payload: {
          orgId: orgId.toString(),
          productId: product._id.toString(),
          warehouseId: warehouse._id.toString(),
          movementId: movement._id.toString(),
          sku: product.sku,
          requestId: requestId ? String(requestId) : null,
        },
      },
    ],
    { session }
  );
  outboxEvents.push(anomalyOutbox.toObject());

  if (quantityDelta < 0 && sourceBalance.quantity <= (product.reorderPoint ?? 0)) {
    const [lowStockOutbox] = await OutboxEvent.create(
      [
        {
          orgId,
          eventType: 'inventory.low_stock',
          eventKey: `low_stock:${movement._id.toString()}`,
          requestId: requestId ? String(requestId) : null,
          payload: {
            orgId: orgId.toString(),
            productId: product._id.toString(),
            warehouseId: warehouse._id.toString(),
            movementId: movement._id.toString(),
            sku: product.sku,
            balanceAfter: sourceBalance.quantity,
            reorderPoint: product.reorderPoint ?? 0,
            requestId: requestId ? String(requestId) : null,
          },
        },
      ],
      { session }
    );
    outboxEvents.push(lowStockOutbox.toObject());
  }
  return outboxEvents;
}

export const inventoryService = {
  async listBalances({ orgId, page, limit, warehouseId, productId, lowStockOnly }) {
    const raw = await inventoryRepository.findBalances({ orgId, warehouseId, productId });
    const enriched = raw
      .filter((b) => b.productId && b.warehouseId)
      .map((b) => {
        const product = /** @type {any} */ (b.productId);
        return {
          _id: b._id,
          orgId: b.orgId,
          product,
          warehouse: b.warehouseId,
          quantity: b.quantity,
          totalValuePaise: b.totalValuePaise,
          avgCostPaise: b.avgCostPaise,
          isLowStock: b.quantity <= (product.reorderPoint ?? 0),
          updatedAt: b.updatedAt,
        };
      });

    const filtered = lowStockOnly ? enriched.filter((b) => b.isLowStock) : enriched;
    const items = filtered.slice((page - 1) * limit, page * limit);
    return { items, meta: buildPaginationMeta({ page, limit, total: filtered.length }) };
  },

  async listMovements({ orgId, page, limit, warehouseId, productId, type }) {
    const { items, total } = await inventoryRepository.findMovementsPaginated({
      orgId,
      page,
      limit,
      warehouseId,
      productId,
      type,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  async recordMovement({ orgId, actorUserId, actorRole, data, requestId }, externalSession = null) {
    const execute = async (session) => {
      const product = await productRepository.findByIdAndOrg(data.productId, orgId, session);
      if (!product) throw new AppError(404, 'NOT_FOUND', 'Product not found');
      const warehouse = await warehouseRepository.findByIdAndOrg(data.warehouseId, orgId, session);
      if (!warehouse) throw new AppError(404, 'NOT_FOUND', 'Warehouse not found');

      const sourceBalance = await inventoryRepository.findOrCreateBalance(
        { orgId, productId: product._id, warehouseId: warehouse._id },
        session
      );

      const { quantityDelta, unitCostPaise, totalCostPaise, destinationBalance } =
        await applyMovementDelta({
          orgId,
          sourceBalance,
          product,
          data,
          session,
        });

      await inventoryRepository.saveBalance(sourceBalance, session);

      const movement = await inventoryRepository.createMovement(
        {
          orgId,
          type: data.type,
          productId: product._id,
          warehouseId: warehouse._id,
          destinationWarehouseId: data.type === 'transfer' ? data.destinationWarehouseId : null,
          quantityDelta,
          unitCostPaise,
          totalCostPaise,
          balanceAfter: sourceBalance.quantity,
          referenceType: data.referenceType || 'manual',
          referenceId: data.referenceId || null,
          notes: data.notes || '',
          actorUserId,
        },
        session
      );

      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: `inventory.${data.type}`,
          resource: 'inventory',
          resourceId: movement._id,
          details: {
            productId: product._id.toString(),
            warehouseId: warehouse._id.toString(),
            quantityDelta,
            totalCostPaise,
            balanceAfter: sourceBalance.quantity,
          },
          requestId,
        },
        session
      );

      const outboxEvents = await emitMovementOutbox({
        orgId,
        movement,
        product,
        warehouse,
        sourceBalance,
        quantityDelta,
        requestId,
        session,
      });

      return {
        movement,
        balance: sourceBalance.toObject(),
        destinationBalance: destinationBalance ? destinationBalance.toObject() : null,
        outboxEvents,
      };
    };

    return externalSession ? execute(externalSession) : withTransaction(execute);
  },
};

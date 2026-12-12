// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { OutboxEvent } from '../../queues/models.js';
import { auditService } from '../audit/service.js';
import { productRepository } from '../products/repository.js';
import { warehouseRepository } from '../warehouses/repository.js';
import { inventoryRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/entities.js').ProductEntity} ProductEntity */
/** @typedef {import('../../types/entities.js').WarehouseEntity} WarehouseEntity */
/** @typedef {import('../../types/requests.js').CreateMovementInput} CreateMovementInput */
/** @typedef {import('../../types/requests.js').ListBalancesQuery} ListBalancesQuery */
/** @typedef {import('../../types/requests.js').ListMovementsQuery} ListMovementsQuery */

/**
 * @typedef {import('mongoose').Document & {
 *   quantity: number,
 *   totalValuePaise: number,
 *   avgCostPaise: number,
 *   toObject: () => Record<string, unknown>
 * }} MutableBalanceDoc
 */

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

/**
 * @param {MutableBalanceDoc} sourceBalance
 * @param {{ unitCostPaise: number }} product
 * @param {{ quantity: number, unitCostPaise?: number | undefined }} data
 */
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

/**
 * @param {MutableBalanceDoc} sourceBalance
 * @param {number} qty
 * @param {string} label
 */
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

/**
 * @param {{
 *   orgId: IdLike,
 *   sourceBalance: MutableBalanceDoc,
 *   product: { _id: import('mongoose').Types.ObjectId },
 *   data: Extract<CreateMovementInput, { type: 'transfer' }>,
 *   session: MongoSession
 * }} params
 */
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

/**
 * @param {MutableBalanceDoc} sourceBalance
 * @param {{ unitCostPaise: number }} product
 * @param {Extract<CreateMovementInput, { type: 'adjustment' }>} data
 */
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

/**
 * @param {{
 *   orgId: IdLike,
 *   sourceBalance: MutableBalanceDoc,
 *   product: { _id: import('mongoose').Types.ObjectId, unitCostPaise: number },
 *   data: CreateMovementInput,
 *   session: MongoSession
 * }} params
 */
async function applyMovementDelta({ orgId, sourceBalance, product, data, session }) {
  if (data.type === 'receipt') return applyReceipt(sourceBalance, product, data);
  if (data.type === 'issue')
    return { ...applyOutbound(sourceBalance, data.quantity, 'issue'), destinationBalance: null };
  if (data.type === 'transfer')
    return applyTransfer({ orgId, sourceBalance, product, data, session });
  return applyAdjustment(sourceBalance, product, data);
}

/**
 * @param {{
 *   orgId: IdLike,
 *   movement: { _id: import('mongoose').Types.ObjectId },
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, reorderPoint?: number | undefined },
 *   warehouse: { _id: import('mongoose').Types.ObjectId },
 *   sourceBalance: { quantity: number },
 *   quantityDelta: number,
 *   requestId?: string | null | undefined,
 *   session: MongoSession
 * }} params
 */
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
  const normRequestId = requestId ? String(requestId) : null;
  const outboxEvents = [];
  const [anomalyOutbox] = await OutboxEvent.create(
    [
      {
        orgId,
        eventType: 'inventory.anomaly_check',
        eventKey: `anomaly_check:${movement._id.toString()}`,
        requestId: normRequestId,
        payload: {
          orgId: orgId.toString(),
          productId: product._id.toString(),
          warehouseId: warehouse._id.toString(),
          movementId: movement._id.toString(),
          sku: product.sku,
          requestId: normRequestId,
        },
      },
    ],
    { session }
  );
  if (anomalyOutbox) outboxEvents.push(anomalyOutbox.toObject());

  if (quantityDelta < 0 && sourceBalance.quantity <= (product.reorderPoint ?? 0)) {
    const [lowStockOutbox] = await OutboxEvent.create(
      [
        {
          orgId,
          eventType: 'inventory.low_stock',
          eventKey: `low_stock:${movement._id.toString()}`,
          requestId: normRequestId,
          payload: {
            orgId: orgId.toString(),
            productId: product._id.toString(),
            warehouseId: warehouse._id.toString(),
            movementId: movement._id.toString(),
            sku: product.sku,
            balanceAfter: sourceBalance.quantity,
            reorderPoint: product.reorderPoint ?? 0,
            requestId: normRequestId,
          },
        },
      ],
      { session }
    );
    if (lowStockOutbox) outboxEvents.push(lowStockOutbox.toObject());
  }
  return outboxEvents;
}

export const inventoryService = {
  /** @param {ListBalancesQuery & { orgId: IdLike }} params */
  async listBalances({ orgId, page, limit, warehouseId, productId, lowStockOnly }) {
    const { items: raw, total } = await inventoryRepository.findBalancesPaginated({
      orgId,
      page,
      limit,
      warehouseId,
      productId,
      lowStockOnly,
    });
    const items = raw.flatMap((b) => {
      if (
        typeof b.productId !== 'object' ||
        b.productId === null ||
        !('sku' in b.productId) ||
        typeof b.warehouseId !== 'object' ||
        b.warehouseId === null ||
        !('code' in b.warehouseId)
      ) {
        return [];
      }
      const product = b.productId;
      const warehouse = b.warehouseId;
      return [
        {
          _id: b._id,
          orgId: b.orgId,
          product,
          warehouse,
          quantity: b.quantity,
          totalValuePaise: b.totalValuePaise,
          avgCostPaise: b.avgCostPaise,
          isLowStock: b.quantity <= (product.reorderPoint ?? 0),
          updatedAt: b.updatedAt,
        },
      ];
    });

    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  /** @param {ListMovementsQuery & { orgId: IdLike }} params */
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

  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   data: CreateMovementInput,
   *   requestId?: string | null | undefined
   * }} params
   * @param {MongoSession | null} [externalSession]
   */
  async recordMovement({ orgId, actorUserId, actorRole, data, requestId }, externalSession = null) {
    /** @param {MongoSession} session */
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

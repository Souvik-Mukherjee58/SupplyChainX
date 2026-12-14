// @ts-check
import { AppError } from '../../utils/envelope.js';
import { computeAvgCostPaise, computeProportionalValuePaise } from '../../utils/money.js';
import { warehouseRepository } from '../warehouses/repository.js';
import { inventoryRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/requests.js').CreateMovementInput} CreateMovementInput */

/**
 * @typedef {import('mongoose').Document & {
 *   quantity: number,
 *   totalValuePaise: number,
 *   avgCostPaise: number,
 *   toObject: () => Record<string, unknown>
 * }} MutableBalanceDoc
 */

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
export async function applyMovementDelta({ orgId, sourceBalance, product, data, session }) {
  if (data.type === 'receipt') return applyReceipt(sourceBalance, product, data);
  if (data.type === 'issue') {
    return { ...applyOutbound(sourceBalance, data.quantity, 'issue'), destinationBalance: null };
  }
  if (data.type === 'transfer') {
    return applyTransfer({ orgId, sourceBalance, product, data, session });
  }
  return applyAdjustment(sourceBalance, product, data);
}

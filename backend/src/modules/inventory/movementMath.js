// Purpose: Applies receipt/issue/transfer deltas through Money and Quantity so valuation rounding is defined once.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { Money } from '../../domain/money.js';
import { Quantity } from '../../domain/quantity.js';
import { warehouseRepository } from '../warehouses/repository.js';
import { balanceRepository } from './balance.repository.js';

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
  const qty = Quantity.from(data.quantity);
  const unit = Money.fromMinor(data.unitCostPaise ?? product.unitCostPaise);
  const total = unit.times(qty);
  const nextQty = Quantity.from(sourceBalance.quantity).add(qty);
  const nextValue = Money.fromMinor(sourceBalance.totalValuePaise).add(total);
  sourceBalance.quantity = nextQty.toNumber();
  sourceBalance.totalValuePaise = nextValue.toMinor();
  sourceBalance.avgCostPaise = nextValue.averagePer(nextQty).toMinor();
  return {
    quantityDelta: qty.toNumber(),
    unitCostPaise: unit.toMinor(),
    totalCostPaise: total.toMinor(),
    destinationBalance: null,
  };
}

/**
 * @param {MutableBalanceDoc} sourceBalance
 * @param {number} qty
 * @param {string} label
 */
function applyOutbound(sourceBalance, qty, label) {
  const take = Quantity.from(qty);
  const onHand = Quantity.from(sourceBalance.quantity);
  if (onHand.isLessThan(take)) {
    throw new AppError(400, 'INSUFFICIENT_STOCK', `Insufficient stock for ${label}`);
  }
  const onHandValue = Money.fromMinor(sourceBalance.totalValuePaise);
  const total = onHandValue.proportional(take, onHand);
  const remainingQty = onHand.subtract(take);
  const remainingValue = onHandValue.subtract(total);
  const unit =
    sourceBalance.avgCostPaise > 0
      ? Money.fromMinor(sourceBalance.avgCostPaise)
      : total.averagePer(take);
  sourceBalance.quantity = remainingQty.toNumber();
  sourceBalance.totalValuePaise = remainingValue.toMinor();
  sourceBalance.avgCostPaise = remainingValue.averagePer(remainingQty).toMinor();
  return {
    quantityDelta: -take.toNumber(),
    unitCostPaise: unit.toMinor(),
    totalCostPaise: total.toMinor(),
  };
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
  // Defence in depth (audit A1): one balance row loaded twice would have its source save
  // overwrite the destination save, losing the moved stock.
  if (String(destWarehouse._id) === String(data.warehouseId).toLowerCase()) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Source and destination warehouses must be different'
    );
  }
  const outbound = applyOutbound(sourceBalance, data.quantity, 'transfer');
  const destinationBalance = await balanceRepository.findOrCreateBalance(
    { orgId, productId: product._id, warehouseId: destWarehouse._id },
    session
  );
  const movedQty = Quantity.from(data.quantity);
  const movedValue = Money.fromMinor(outbound.totalCostPaise);
  const destQty = Quantity.from(destinationBalance.quantity).add(movedQty);
  const destValue = Money.fromMinor(destinationBalance.totalValuePaise).add(movedValue);
  destinationBalance.quantity = destQty.toNumber();
  destinationBalance.totalValuePaise = destValue.toMinor();
  destinationBalance.avgCostPaise = destValue.averagePer(destQty).toMinor();
  await balanceRepository.saveBalance(destinationBalance, session);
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

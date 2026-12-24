// Purpose: Low-stock workflow: decide whether to reorder and create one draft requisition per event.
// @ts-check
import { computeLineTotalPaise } from '../utils/money.js';
import { balanceRepository } from '../modules/inventory/balance.repository.js';
import { onOrderRepository } from '../modules/procurement/onOrder.repository.js';
import { productRepository } from '../modules/products/repository.js';
import { computeOrderUpToQty } from '../domain/reorderPolicy.js';
import {
  buildAutoReorderNotes,
  findExistingAutoReorder,
  rankLinkedSuppliers,
} from './reorderHelpers.js';
import { forecastFor } from './reorderPrepare.js';
import { createReorderNotification, persistReorderDraft } from './reorderPersistence.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/events.js').LowStockEventPayload} LowStockEventPayload */
/** @typedef {import('./reorderHelpers.js').RankedSupplier} RankedSupplier */
/** @typedef {import('./reorderPrepare.js').PreparedReorder} PreparedReorder */
/** @typedef {import('./reorderHelpers.js').ReorderPlan} ReorderPlan */

export { prepareLowStockReorder } from './reorderPrepare.js';

/**
 * @param {{
 *   orgId: IdLike,
 *   productId: string | undefined,
 *   warehouseId: string | undefined,
 *   eventKey: string,
 *   session: MongoSession
 * }} params
 */
async function loadReorderContext({ orgId, productId, warehouseId, eventKey, session }) {
  if (!productId || !warehouseId) {
    return { skipResult: { skipped: true, reason: 'product_not_found' } };
  }
  const product = await productRepository.findByIdAndOrg(productId, orgId, session);
  if (!product) {
    return { skipResult: { skipped: true, reason: 'product_not_found' } };
  }
  const dup = await findExistingAutoReorder({
    orgId,
    warehouseId,
    productId: product._id,
    eventKey,
    session,
  });
  if (dup) {
    return { skipResult: dup };
  }
  const rankedSuppliers = await rankLinkedSuppliers({ orgId, product, session });
  return { product, warehouseId, rankedSuppliers };
}

/**
 * @param {{ calc: ReturnType<typeof computeOrderUpToQty> }} params
 */
function skipFor({ calc }) {
  if (calc.coveredByOnOrder) {
    return {
      skipped: true,
      reason: 'covered_by_stock_on_order',
      onOrderQty: calc.onOrderQty,
      explanation: calc.explanation,
    };
  }
  if (calc.coveredByStock) {
    // H1: stock on hand already reaches the reorder level, so an order would only add stock.
    return { skipped: true, reason: 'covered_by_stock_on_hand', explanation: calc.explanation };
  }
  return null;
}

/**
 * Decide supplier and quantity for an automatic reorder (H1): order up to the lead-time demand
 * quantile at the target service level, minus stock on hand and on order.
 * @param {{
 *   orgId: IdLike,
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, reorderPoint?: number, serviceLevel?: number | null },
 *   warehouseId: IdLike,
 *   balanceAfter: number,
 *   rankedSuppliers: RankedSupplier[],
 *   prepared: PreparedReorder | null | undefined,
 *   config: AppConfig,
 *   session: MongoSession
 * }} params
 */
async function planReorder({
  orgId,
  product,
  warehouseId,
  balanceAfter,
  rankedSuppliers,
  prepared,
  config,
  session,
}) {
  const forecast = await forecastFor({
    prepared,
    orgId,
    product,
    warehouseId,
    rankedSuppliers,
    config,
    session,
  });
  const keys = { orgId, warehouseId, productId: product._id };
  const onOrderQty = await onOrderRepository.sumQuantityOnOrder(keys, session);
  // F4: on hand is re-read in the transaction, like on order; the event's balance is a fallback.
  const onHand = (await balanceRepository.findQuantity(keys, session)) ?? balanceAfter;
  const { inputs, leadTimeDemand } = forecast;
  const calc = computeOrderUpToQty({
    currentStock: onHand,
    reorderLevel: leadTimeDemand.quantile,
    onOrderQty,
  });
  /** @type {ReorderPlan} */
  const plan = {
    serviceLevel: inputs.serviceLevel,
    reorderLevel: calc.reorderLevel,
    quantile: leadTimeDemand.quantile,
    quantileMethod: leadTimeDemand.method,
    leadTimeDemandMean: leadTimeDemand.mean,
    leadTimeDays: inputs.leadTimeDays,
    leadTimeDefaulted: inputs.leadTimeDefaulted,
    reviewPeriodDays: inputs.reviewPeriodDays,
    protectionDays: inputs.protectionDays,
    onHand,
    onOrder: onOrderQty,
    suggestedQty: calc.suggestedQty,
    forecastSource: forecast.forecastSource,
    forecastModel: forecast.forecastModelInfo,
  };
  return { bestSupplier: rankedSuppliers[0] ?? null, calc, plan, skipResult: skipFor({ calc }) };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, name: string, unitCostPaise: number, reorderPoint?: number, safetyStock?: number },
 *   warehouseId: IdLike,
 *   balanceAfter: number,
 *   rankedSuppliers: RankedSupplier[],
 *   eventKey: string,
 *   prepared: PreparedReorder | null | undefined,
 *   config: AppConfig,
 *   session: MongoSession
 * }} params
 */
async function executeAutoReorder({
  orgId,
  product,
  warehouseId,
  balanceAfter,
  rankedSuppliers,
  eventKey,
  prepared,
  config,
  session,
}) {
  const { bestSupplier, calc, plan, skipResult } = await planReorder({
    orgId,
    product,
    warehouseId,
    balanceAfter,
    rankedSuppliers,
    prepared,
    config,
    session,
  });
  if (skipResult) return skipResult;
  const createdReq = await persistReorderDraft({
    orgId,
    warehouseId,
    bestSupplier,
    product,
    eventKey,
    plan,
    lineTotalPaise: computeLineTotalPaise(calc.suggestedQty, product.unitCostPaise),
    notes: buildAutoReorderNotes({ bestSupplier, rankedCount: rankedSuppliers.length, plan, calc }),
    session,
  });
  return createReorderNotification({
    orgId,
    createdReq,
    product,
    warehouseId,
    plan,
    calc,
    rankedSuppliers,
    session,
  });
}

/**
 * Inside the transaction: database work only. The forecast comes from prepareLowStockReorder.
 * @param {{
 *   payload: LowStockEventPayload,
 *   eventKey: string,
 *   prepared?: PreparedReorder | null | undefined,
 *   config: AppConfig,
 *   session: MongoSession
 * }} params
 */
export async function processLowStockReorder({ payload, eventKey, prepared, config, session }) {
  const { orgId, productId, warehouseId, balanceAfter } = payload;
  const ctx = await loadReorderContext({ orgId, productId, warehouseId, eventKey, session });
  if ('skipResult' in ctx) return ctx.skipResult;
  return executeAutoReorder({
    orgId,
    product: ctx.product,
    warehouseId: ctx.warehouseId,
    balanceAfter,
    rankedSuppliers: ctx.rankedSuppliers,
    eventKey,
    prepared,
    config,
    session,
  });
}

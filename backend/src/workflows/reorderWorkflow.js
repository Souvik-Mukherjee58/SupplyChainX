// Purpose: Low-stock workflow: decide whether to reorder and create one draft requisition per event.
// @ts-check
import { computeLineTotalPaise } from '../utils/money.js';
import { onOrderRepository } from '../modules/procurement/onOrder.repository.js';
import { productRepository } from '../modules/products/repository.js';
import { supplierRepository } from '../modules/suppliers/repository.js';
import {
  buildAutoReorderNotes,
  computeSuggestedReorderQty,
  findExistingAutoReorder,
  preferSupplier,
  rankSuppliersByOnTimeRate,
} from './reorderHelpers.js';
import { resolveForecastDemand } from './reorderForecast.js';
import { createReorderNotification, persistReorderDraft } from './reorderPersistence.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/events.js').LowStockEventPayload} LowStockEventPayload */
/** @typedef {import('./reorderHelpers.js').RankedSupplier} RankedSupplier */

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
  const suppliers = await supplierRepository.findActiveByOrg(orgId, session);
  const rankedSuppliers = preferSupplier(
    rankSuppliersByOnTimeRate(suppliers),
    product.preferredSupplierId
  );
  return { product, warehouseId, rankedSuppliers };
}

/**
 * Decide supplier, horizon and quantity for an automatic reorder: the preferred or best-ranked
 * supplier's lead time sets the horizon, and stock already on order is subtracted.
 * @param {{
 *   orgId: IdLike,
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, reorderPoint?: number, safetyStock?: number },
 *   warehouseId: IdLike,
 *   balanceAfter: number,
 *   rankedSuppliers: RankedSupplier[],
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   requestId: string | null,
 *   session: MongoSession
 * }} params
 */
async function planReorder({
  orgId,
  product,
  warehouseId,
  balanceAfter,
  rankedSuppliers,
  config,
  fetchImpl,
  requestId,
  session,
}) {
  const bestSupplier = rankedSuppliers[0] ?? null;
  const horizonDays = bestSupplier?.leadTimeDays ?? 14;
  const { forecastTotalQty, forecastSource, forecastModelInfo } = await resolveForecastDemand({
    orgId,
    product,
    warehouseId,
    horizonDays,
    config,
    fetchImpl,
    requestId,
  });
  const onOrderQty = await onOrderRepository.sumQuantityOnOrder(
    { orgId, warehouseId, productId: product._id },
    session
  );
  const calc = computeSuggestedReorderQty({
    currentStock: balanceAfter,
    forecastTotalQty,
    reorderPoint: product.reorderPoint,
    safetyStock: product.safetyStock,
    onOrderQty,
  });
  const skipResult = calc.coveredByOnOrder
    ? {
        skipped: true,
        reason: 'covered_by_stock_on_order',
        onOrderQty: calc.onOrderQty,
        explanation: calc.explanation,
      }
    : null;
  return { bestSupplier, horizonDays, calc, forecastSource, forecastModelInfo, skipResult };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, name: string, unitCostPaise: number, reorderPoint?: number, safetyStock?: number },
 *   warehouseId: IdLike,
 *   balanceAfter: number,
 *   rankedSuppliers: RankedSupplier[],
 *   eventKey: string,
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   requestId: string | null,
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
  config,
  fetchImpl,
  requestId,
  session,
}) {
  const plan = await planReorder({
    orgId,
    product,
    warehouseId,
    balanceAfter,
    rankedSuppliers,
    config,
    fetchImpl,
    requestId,
    session,
  });
  if (plan.skipResult) return plan.skipResult;
  const { bestSupplier, horizonDays, calc, forecastSource, forecastModelInfo } = plan;
  const createdReq = await persistReorderDraft({
    orgId,
    warehouseId,
    bestSupplier,
    product,
    eventKey,
    calc,
    lineTotalPaise: computeLineTotalPaise(calc.suggestedQty, product.unitCostPaise),
    notes: buildAutoReorderNotes({
      bestSupplier,
      rankedCount: rankedSuppliers.length,
      forecastSource,
      forecastModelInfo,
      horizonDays,
      calc,
    }),
    forecastSource,
    session,
  });
  return createReorderNotification({
    orgId,
    createdReq,
    product,
    warehouseId,
    balanceAfter,
    horizonDays,
    calc,
    rankedSuppliers,
    session,
  });
}

/**
 * @param {{
 *   payload: LowStockEventPayload,
 *   eventKey: string,
 *   config: AppConfig,
 *   fetchImpl?: FetchFn,
 *   requestId?: string | null,
 *   session: MongoSession
 * }} params
 */
export async function processLowStockReorder({
  payload,
  eventKey,
  config,
  fetchImpl = globalThis.fetch,
  requestId = null,
  session,
}) {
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
    config,
    fetchImpl,
    requestId: requestId ?? payload.requestId ?? null,
    session,
  });
}

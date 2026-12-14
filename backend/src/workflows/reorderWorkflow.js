// Purpose: Low-stock workflow: decide whether to reorder and create one draft requisition per event.
// @ts-check
import { computeLineTotalPaise } from '../utils/money.js';
import { productRepository } from '../modules/products/repository.js';
import { supplierRepository } from '../modules/suppliers/repository.js';
import {
  buildAutoReorderNotes,
  computeSuggestedReorderQty,
  findExistingAutoReorder,
  rankSuppliersByOnTimeRate,
  resolveForecastDemand,
} from './reorderHelpers.js';
import {
  SYSTEM_REORDER_ACTOR_ID,
  createReorderNotification,
  persistReorderDraft,
} from './reorderPersistence.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/events.js').LowStockEventPayload} LowStockEventPayload */
/** @typedef {import('./reorderHelpers.js').RankedSupplier} RankedSupplier */

export { SYSTEM_REORDER_ACTOR_ID, computeSuggestedReorderQty, rankSuppliersByOnTimeRate };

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
  const rankedSuppliers = rankSuppliersByOnTimeRate(suppliers);
  return { product, warehouseId, rankedSuppliers };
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
  const calc = computeSuggestedReorderQty({
    currentStock: balanceAfter,
    forecastTotalQty,
    reorderPoint: product.reorderPoint,
    safetyStock: product.safetyStock,
  });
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

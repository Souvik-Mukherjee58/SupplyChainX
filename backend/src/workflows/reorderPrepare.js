// Purpose: The part of the low-stock workflow that runs before its transaction (B2): read the product and suppliers as committed and get the demand forecast, which may call the ML service, so no ML call happens inside the transaction.
// @ts-check
import { productRepository } from '../modules/products/repository.js';
import { supplierRepository } from '../modules/suppliers/repository.js';
import { preferSupplier, rankSuppliersByOnTimeRate } from './reorderHelpers.js';
import { resolveForecastDemand } from './reorderForecast.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/events.js').LowStockEventPayload} LowStockEventPayload */
/** @typedef {import('./reorderHelpers.js').RankedSupplier} RankedSupplier */

/**
 * @typedef {{
 *   horizonDays: number,
 *   forecastTotalQty: number,
 *   forecastSource: string,
 *   forecastModelInfo: string
 * }} PreparedReorder
 */

/**
 * Before the transaction (B2): read the product and suppliers as committed, pick the horizon, and
 * get the demand forecast, which may call the ML service. Returns null when there is nothing to
 * forecast; the transaction then re-reads everything and decides.
 * @param {{
 *   payload: LowStockEventPayload,
 *   config: AppConfig,
 *   fetchImpl?: FetchFn,
 *   requestId?: string | null
 * }} params
 * @returns {Promise<PreparedReorder | null>}
 */
export async function prepareLowStockReorder({
  payload,
  config,
  fetchImpl = globalThis.fetch,
  requestId = null,
}) {
  const { orgId, productId, warehouseId } = payload;
  if (!productId || !warehouseId) return null;
  const product = await productRepository.findByIdAndOrg(productId, orgId);
  if (!product) return null;
  const suppliers = await supplierRepository.findActiveByOrg(orgId);
  const rankedSuppliers = preferSupplier(
    rankSuppliersByOnTimeRate(suppliers),
    product.preferredSupplierId
  );
  const horizonDays = horizonFor(rankedSuppliers);
  const forecast = await resolveForecastDemand({
    orgId,
    product,
    warehouseId,
    horizonDays,
    config,
    fetchImpl,
    requestId: requestId ?? payload.requestId ?? null,
  });
  return { horizonDays, ...forecast };
}

/** @param {RankedSupplier[]} rankedSuppliers */
export const horizonFor = (rankedSuppliers) => rankedSuppliers[0]?.leadTimeDays ?? 14;

/**
 * The prepared demand forecast, or, if none was prepared (the product appeared after the
 * prepare step read it), the history-only estimate: a database read, never an ML call.
 * @param {{
 *   prepared: PreparedReorder | null | undefined,
 *   orgId: IdLike,
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, reorderPoint?: number },
 *   warehouseId: IdLike,
 *   horizonDays: number,
 *   config: AppConfig
 * }} params
 */
export async function forecastFor({ prepared, orgId, product, warehouseId, horizonDays, config }) {
  if (prepared) return prepared;
  const noMl = /** @type {AppConfig} */ ({ ...config, ML_SERVICE_URL: '' });
  const forecast = await resolveForecastDemand({
    orgId,
    product,
    warehouseId,
    horizonDays,
    config: noMl,
    fetchImpl: globalThis.fetch,
  });
  return { horizonDays, ...forecast };
}

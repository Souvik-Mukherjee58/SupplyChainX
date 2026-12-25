// Purpose: The part of the low-stock workflow that runs before its transaction (B2): read the product, suppliers and reorder settings as committed and get the demand forecast and lead-time quantile, which may call the ML service, so no ML call happens inside the transaction.
// @ts-check
import { procurementRepository } from '../modules/procurement/repository.js';
import { productRepository } from '../modules/products/repository.js';
import { reorderSettingsRepository } from '../modules/procurement/reorderSettings.repository.js';
import { leadTimeFor, resolveServiceLevel } from '../domain/reorderPolicy.js';
import { rankLinkedSuppliers } from './reorderHelpers.js';
import { resolveForecastDemand } from './reorderForecast.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/events.js').LowStockEventPayload} LowStockEventPayload */
/** @typedef {import('./reorderHelpers.js').RankedSupplier} RankedSupplier */
/** @typedef {import('./reorderForecast.js').ReorderInputs} ReorderInputs */
/** @typedef {import('./reorderForecast.js').LeadTimeDemand} LeadTimeDemand */

/**
 * @typedef {{
 *   inputs: ReorderInputs,
 *   forecastSource: string,
 *   forecastModelInfo: string,
 *   leadTimeDemand: LeadTimeDemand
 * }} PreparedReorder
 */

/**
 * The service level and protection period for a reorder (H1): the product's service level if
 * set, else the org's; the best-ranked supplier's lead time, or the default (flagged) when
 * there is no supplier or it has no lead time; plus the org's review period.
 * @param {{
 *   orgId: IdLike,
 *   product: { serviceLevel?: number | null },
 *   rankedSuppliers: RankedSupplier[],
 *   session?: MongoSession | null
 * }} params
 * @returns {Promise<ReorderInputs>}
 */
async function reorderInputs({ orgId, product, rankedSuppliers, session = null }) {
  const settings = await reorderSettingsRepository.findForOrg(orgId, session);
  const { leadTimeDays, leadTimeDefaulted } = leadTimeFor(rankedSuppliers[0]);
  return {
    serviceLevel: resolveServiceLevel({
      productServiceLevel: product.serviceLevel,
      orgServiceLevel: settings.serviceLevel,
    }),
    reviewPeriodDays: settings.reviewPeriodDays,
    leadTimeDays,
    leadTimeDefaulted,
    protectionDays: leadTimeDays + settings.reviewPeriodDays,
    supplierId: rankedSuppliers[0] ? String(rankedSuppliers[0]._id) : null,
  };
}

/**
 * Before the transaction (B2): read the product, suppliers and settings as committed, and get
 * the demand forecast and quantile, which may call the ML service. Returns null when there is
 * nothing to forecast; the transaction then re-reads everything and decides.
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
  // F33: an open auto-reorder draft means the transaction will deduplicate this event; no forecast.
  const open = await procurementRepository.findOpenAutoReorder({
    orgId,
    warehouseId,
    productId: product._id,
  });
  if (open) return null;
  const rankedSuppliers = await rankLinkedSuppliers({ orgId, product });
  const inputs = await reorderInputs({ orgId, product, rankedSuppliers });
  const forecast = await resolveForecastDemand({
    orgId,
    product,
    warehouseId,
    inputs,
    config,
    fetchImpl,
    requestId: requestId ?? payload.requestId ?? null,
  });
  return { inputs, ...forecast };
}

/**
 * The prepared forecast, or, if none was prepared (the product appeared after the prepare step
 * read it) or it was prepared for another supplier, the history-only estimates: database reads,
 * never an ML call.
 * @param {{
 *   prepared: PreparedReorder | null | undefined,
 *   orgId: IdLike,
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, reorderPoint?: number, serviceLevel?: number | null },
 *   warehouseId: IdLike,
 *   rankedSuppliers: RankedSupplier[],
 *   config: AppConfig,
 *   session: MongoSession
 * }} params
 * @returns {Promise<PreparedReorder>}
 */
export async function forecastFor({
  prepared,
  orgId,
  product,
  warehouseId,
  rankedSuppliers,
  config,
  session,
}) {
  // The prepared forecast is used only if it was computed for the supplier the draft will name
  // (review R5): the preferred supplier may have changed between prepare and this transaction.
  const supplierId = rankedSuppliers[0] ? String(rankedSuppliers[0]._id) : null;
  if (prepared && prepared.inputs.supplierId === supplierId) return prepared;
  const inputs = await reorderInputs({ orgId, product, rankedSuppliers, session });
  const noMl = /** @type {AppConfig} */ ({ ...config, ML_SERVICE_URL: '' });
  const forecast = await resolveForecastDemand({
    orgId,
    product,
    warehouseId,
    inputs,
    config: noMl,
    fetchImpl: globalThis.fetch,
  });
  return { inputs, ...forecast };
}

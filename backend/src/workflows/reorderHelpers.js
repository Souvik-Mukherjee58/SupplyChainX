// Purpose: Reorder maths: supplier ranking, forecast-backed demand and suggested quantity, kept pure for testing.
// @ts-check
import { procurementRepository } from '../modules/procurement/repository.js';
import { supplierRepository } from '../modules/suppliers/repository.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */

/**
 * @typedef {object} SupplierCandidate
 * @property {import('mongoose').Types.ObjectId} _id
 * @property {string} name
 * @property {boolean} [isActive]
 * @property {number} [totalDeliveries]
 * @property {number} [onTimeDeliveries]
 * @property {number} [leadTimeDays]
 */

/**
 * @typedef {SupplierCandidate & { onTimeRate: number }} RankedSupplier
 */

/**
 * @param {SupplierCandidate[]} suppliers
 * @returns {RankedSupplier[]}
 */
export function rankSuppliersByOnTimeRate(suppliers) {
  return [...suppliers]
    .filter((s) => s.isActive !== false)
    .map((s) => {
      const total = s.totalDeliveries ?? 0;
      const onTime = s.onTimeDeliveries ?? 0;
      return { ...s, onTimeRate: total > 0 ? onTime / total : 0 };
    })
    .sort((a, b) => {
      if (b.onTimeRate !== a.onTimeRate) return b.onTimeRate - a.onTimeRate;
      if ((b.totalDeliveries ?? 0) !== (a.totalDeliveries ?? 0)) {
        return (b.totalDeliveries ?? 0) - (a.totalDeliveries ?? 0);
      }
      return (a.leadTimeDays ?? 7) - (b.leadTimeDays ?? 7);
    });
}

/**
 * Put the product's preferred supplier first when it is among the active candidates; otherwise
 * keep the on-time ranking.
 * @param {RankedSupplier[]} ranked
 * @param {import('mongoose').Types.ObjectId | string | null | undefined} preferredSupplierId
 * @returns {RankedSupplier[]}
 */
export function preferSupplier(ranked, preferredSupplierId) {
  if (!preferredSupplierId) return ranked;
  const preferred = ranked.find((s) => String(s._id) === String(preferredSupplierId));
  return preferred ? [preferred, ...ranked.filter((s) => s !== preferred)] : ranked;
}

/**
 * The suppliers an auto-reorder may choose from, best first (F4): the product's preferred supplier
 * and the suppliers that have supplied it before, if active. An unrelated supplier is never
 * picked just because it ranks well; with none linked, the list is empty and the draft gets no
 * supplier.
 * @param {{
 *   orgId: IdLike,
 *   product: { _id: import('mongoose').Types.ObjectId, preferredSupplierId?: import('mongoose').Types.ObjectId | string | null },
 *   session?: MongoSession | null
 * }} params
 * @returns {Promise<RankedSupplier[]>}
 */
export async function rankLinkedSuppliers({ orgId, product, session = null }) {
  const [active, pastIds] = await Promise.all([
    supplierRepository.findActiveByOrg(orgId, session),
    procurementRepository.findSupplierIdsForProduct({ orgId, productId: product._id }, session),
  ]);
  const linked = new Set(pastIds.map(String));
  if (product.preferredSupplierId) linked.add(String(product.preferredSupplierId));
  const candidates = active.filter((s) => linked.has(String(s._id)));
  return preferSupplier(rankSuppliersByOnTimeRate(candidates), product.preferredSupplierId);
}

/**
 * @param {{
 *   currentStock: number,
 *   forecastTotalQty: number,
 *   reorderPoint?: number | undefined,
 *   safetyStock?: number | undefined,
 *   onOrderQty?: number | undefined
 * }} params
 */
export function computeSuggestedReorderQty({
  currentStock,
  forecastTotalQty,
  reorderPoint,
  safetyStock,
  onOrderQty = 0,
}) {
  const safetyStockUsed = safetyStock ?? Math.max(1, Math.ceil((reorderPoint || 1) * 0.5));
  const forecastedDemand = Math.max(0, Math.ceil(forecastTotalQty || 0));
  const need = forecastedDemand + safetyStockUsed - currentStock - onOrderQty;
  // Stock already on order that covers the need means nothing more should be ordered.
  const coveredByOnOrder = onOrderQty > 0 && need <= 0;
  const suggestedQty = coveredByOnOrder ? 0 : Math.max(1, need);
  const explanation = `Suggested qty = max(1, ceil(forecastDemand(${forecastedDemand})) + safetyStock(${safetyStockUsed}) - currentStock(${currentStock}) - onOrder(${onOrderQty})) = ${suggestedQty}`;
  return {
    suggestedQty,
    safetyStockUsed,
    forecastedDemand,
    onOrderQty,
    coveredByOnOrder,
    explanation,
  };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   warehouseId: IdLike,
 *   productId: IdLike,
 *   eventKey: string,
 *   session: MongoSession
 * }} params
 */
export async function findExistingAutoReorder({
  orgId,
  warehouseId,
  productId,
  eventKey,
  session,
}) {
  const existingOpen = await procurementRepository.findOpenAutoReorder(
    { orgId, warehouseId, productId },
    session
  );
  if (existingOpen) {
    return {
      deduplicated: true,
      reason: 'open_auto_reorder_exists',
      requisitionId: existingOpen._id.toString(),
      reqNumber: existingOpen.reqNumber,
    };
  }

  const sameKeyExisting = await procurementRepository.findRequisitionBySourceEventKey(
    { orgId, sourceEventKey: eventKey },
    session
  );
  if (sameKeyExisting) {
    return {
      deduplicated: true,
      reason: 'duplicate_event_key',
      requisitionId: sameKeyExisting._id.toString(),
    };
  }
  return null;
}

/**
 * @param {{
 *   bestSupplier: RankedSupplier | null,
 *   rankedCount: number,
 *   forecastSource: string,
 *   forecastModelInfo: string,
 *   horizonDays: number,
 *   calc: { explanation: string }
 * }} params
 * @returns {string}
 */
export function buildAutoReorderNotes({
  bestSupplier,
  rankedCount,
  forecastSource,
  forecastModelInfo,
  horizonDays,
  calc,
}) {
  const supplierText = bestSupplier
    ? `Selected supplier: ${bestSupplier.name} (${Math.round(bestSupplier.onTimeRate * 100)}% on-time, ${bestSupplier.leadTimeDays}d lead time, ranked #1 of ${rankedCount})`
    : 'No supplier is linked to this product (no preferred supplier, no past purchase order); assign a supplier before approval';
  return `Auto-reorder (${forecastSource}: ${forecastModelInfo}, horizon ${horizonDays}d). ${calc.explanation}. ${supplierText}.`;
}

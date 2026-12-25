// Purpose: Reorder helpers: supplier ranking, duplicate detection and the draft's explanation (the quantity maths is in domain/reorderPolicy.js).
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
function preferSupplier(ranked, preferredSupplierId) {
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
  // F23: sequential, as both may run on the same transaction session.
  const active = await supplierRepository.findActiveByOrg(orgId, session);
  const pastIds = await procurementRepository.findSupplierIdsForProduct(
    { orgId, productId: product._id },
    session
  );
  const linked = new Set(pastIds.map(String));
  if (product.preferredSupplierId) linked.add(String(product.preferredSupplierId));
  const candidates = active.filter((s) => linked.has(String(s._id)));
  return preferSupplier(rankSuppliersByOnTimeRate(candidates), product.preferredSupplierId);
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
 * @typedef {{
 *   serviceLevel: number,
 *   reorderLevel: number,
 *   quantile: number,
 *   quantileMethod: string,
 *   leadTimeDemandMean: number,
 *   leadTimeDays: number,
 *   leadTimeDefaulted: boolean,
 *   reviewPeriodDays: number,
 *   protectionDays: number,
 *   onHand: number,
 *   onOrder: number,
 *   suggestedQty: number,
 *   forecastSource: string,
 *   forecastModel: string
 * }} ReorderPlan
 */

/**
 * The draft's notes: the quantity formula, where the reorder level came from, and the supplier.
 * @param {{
 *   bestSupplier: RankedSupplier | null,
 *   rankedCount: number,
 *   plan: ReorderPlan,
 *   calc: { explanation: string }
 * }} params
 * @returns {string}
 */
export function buildAutoReorderNotes({ bestSupplier, rankedCount, plan, calc }) {
  const supplierText = bestSupplier
    ? `Selected supplier: ${bestSupplier.name} (${Math.round(bestSupplier.onTimeRate * 100)}% on-time, ${bestSupplier.leadTimeDays}d lead time, ranked #1 of ${rankedCount})`
    : 'No supplier is linked to this product (no preferred supplier, no past purchase order); assign a supplier before approval';
  const leadText = plan.leadTimeDefaulted
    ? `lead time ${plan.leadTimeDays}d (default: no supplier lead time; check before approval)`
    : `lead time ${plan.leadTimeDays}d`;
  const levelText = `Reorder level = ${plan.quantileMethod} quantile of demand at ${Math.round(plan.serviceLevel * 1000) / 10}% service over ${plan.protectionDays}d (${leadText} + review ${plan.reviewPeriodDays}d; mean demand ${plan.leadTimeDemandMean})`;
  return `Auto-reorder (${plan.forecastSource}: ${plan.forecastModel}). ${calc.explanation}. ${levelText}. ${supplierText}.`;
}

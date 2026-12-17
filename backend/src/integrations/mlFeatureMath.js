// Purpose: Pure ML feature arithmetic, kept bit-for-bit identical to ml-service/app/feature_math.py.
// @ts-check

/**
 * @typedef {object} AnomalyFeatureInputs
 * @property {string} movementType
 * @property {number} quantityDelta
 * @property {number | null | undefined} unitCostPaise
 * @property {number} createdAtMs
 * @property {number} productUnitCostPaise
 * @property {number | null | undefined} reorderPoint
 * @property {readonly number[]} priorQuantityDeltas
 */

/**
 * @typedef {object} MovementAnomalyFeatures
 * @property {number} absQty
 * @property {number} qtyToAvgRatio
 * @property {number} qtyZVsProduct
 * @property {number} isNegativeAdjustment
 * @property {number} hourOfDay
 * @property {number} unitCostRatio
 */

const MIN_HISTORY = 3;
const DEFAULT_SUPPLIER_ON_TIME_RATE = 0.85;
const PEAK_MONTHS = new Set([10, 11, 12]);

/** @type {Readonly<Record<string, number>>} */
const CARRIER_RELIABILITY = Object.freeze({
  'SIM-EXPRESS': 0.91,
  'SIM-BACKUP-AIR': 0.91,
  'SIM-FREIGHT': 0.84,
});
const DEFAULT_CARRIER_RELIABILITY = 0.78;

/**
 * Round to 4 decimals, half toward +infinity, with the same IEEE-754 steps as
 * ml-service/app/feature_math.py::round4. Not `toFixed`, which rounds half away from zero on the
 * exact binary value, and not Python's half-even `round`/`np.round`: those disagree on exact ties
 * such as -1/32 and 1/32.
 * @param {number} value
 * @returns {number}
 */
export function round4(value) {
  return Math.floor(value * 10000 + 0.5) / 10000;
}

/** @param {readonly number[]} values */
function mean(values) {
  let total = 0;
  for (const v of values) total += v;
  return total / values.length;
}

/** @param {readonly number[]} values @param {number} center */
function populationStd(values, center) {
  let acc = 0;
  for (const v of values) {
    const d = v - center;
    acc += d * d;
  }
  return Math.sqrt(acc / values.length);
}

/**
 * Features for one stock movement against its product's recent movement history.
 * @param {AnomalyFeatureInputs} inputs
 * @returns {MovementAnomalyFeatures}
 */
export function anomalyFeatures(inputs) {
  const absQty = Math.abs(inputs.quantityDelta);
  let meanQty = Math.max(10, (inputs.reorderPoint || 10) * 2);
  let stdQty = Math.max(4, meanQty * 0.25);
  if (inputs.priorQuantityDeltas.length >= MIN_HISTORY) {
    const values = inputs.priorQuantityDeltas.map((q) => Math.abs(q));
    meanQty = Math.max(1, mean(values));
    stdQty = Math.max(2, populationStd(values, meanQty));
  }
  const cost = inputs.unitCostPaise ?? inputs.productUnitCostPaise;
  return {
    absQty,
    qtyToAvgRatio: round4(absQty / meanQty),
    qtyZVsProduct: round4((absQty - meanQty) / stdQty),
    isNegativeAdjustment: inputs.movementType === 'adjustment' && inputs.quantityDelta < 0 ? 1 : 0,
    hourOfDay: new Date(inputs.createdAtMs).getUTCHours(),
    unitCostRatio:
      inputs.productUnitCostPaise > 0 ? round4(cost / inputs.productUnitCostPaise) : 1.0,
  };
}

/**
 * Share of on-time deliveries, or the prior when the supplier has no history.
 * @param {number | null | undefined} onTimeDeliveries
 * @param {number | null | undefined} totalDeliveries
 * @returns {number}
 */
export function supplierOnTimeRate(onTimeDeliveries, totalDeliveries) {
  const total = totalDeliveries ?? 0;
  if (total <= 0) return DEFAULT_SUPPLIER_ON_TIME_RATE;
  return round4((onTimeDeliveries ?? 0) / total);
}

/**
 * Static reliability prior per simulated carrier.
 * @param {string} carrierCode
 * @returns {number}
 */
export function carrierReliability(carrierCode) {
  return CARRIER_RELIABILITY[carrierCode] ?? DEFAULT_CARRIER_RELIABILITY;
}

/**
 * 1 when the timestamp falls in October to December (UTC).
 * @param {number} createdAtMs
 * @returns {0 | 1}
 */
export function isPeakMonth(createdAtMs) {
  return PEAK_MONTHS.has(new Date(createdAtMs).getUTCMonth() + 1) ? 1 : 0;
}

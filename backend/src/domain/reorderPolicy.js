// Purpose: Reorder policy maths (H1): target service level, protection period, the history-only lead-time demand quantile, and the order-up-to quantity. Pure, for testing.
// @ts-check

/** Target probability of no stockout before the next order can arrive, when nothing is set. */
export const DEFAULT_SERVICE_LEVEL = 0.95;
/** How often stock is reviewed for reordering, when the org has not set it. */
export const DEFAULT_REVIEW_PERIOD_DAYS = 7;
/**
 * Lead time assumed when the product has no linked supplier or the supplier has no lead time.
 * Two weeks, the horizon auto-reorders used before H1; the draft is flagged so a buyer checks it.
 */
export const DEFAULT_LEAD_TIME_DAYS = 14;
/** Issue history sent to the forecast: a year, the window the H1 simulation evaluated. */
export const REORDER_HISTORY_DAYS = 364;
/** Weeks of history needed before the spread of weekly demand is measured. */
const MIN_WEEKS_FOR_SPREAD = 4;
/** Longest supplier lead time the API accepts. */
export const MAX_LEAD_TIME_DAYS = 365;
/** Longest review period an org may set. */
export const MAX_REVIEW_PERIOD_DAYS = 90;
/** Longest protection period a reorder can ask the ML service for (review R4). */
export const MAX_PROTECTION_DAYS = MAX_LEAD_TIME_DAYS + MAX_REVIEW_PERIOD_DAYS;
export const SERVICE_LEVEL_MIN = 0.5;
export const SERVICE_LEVEL_MAX = 0.995;

const DAY_MS = 86_400_000;
const P_LOW = 0.02425;
const ACKLAM_A = [
  -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716,
  2.506628277459239,
];
const ACKLAM_B = [
  -54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572,
];
const ACKLAM_C = [
  -0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734,
  4.374664141464968, 2.938163982698783,
];
const ACKLAM_D = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];

/**
 * Polynomial with coefficients from the highest power down, evaluated at x.
 * @param {number[]} coeffs
 * @param {number} x
 */
const horner = (coeffs, x) => coeffs.reduce((acc, c) => acc * x + c);

/** @param {number} q */
const tailQuantile = (q) => horner(ACKLAM_C, q) / horner([...ACKLAM_D, 1], q);

/**
 * Inverse of the standard normal CDF (Acklam's rational approximation, relative error < 1.2e-9).
 * @param {number} p probability in (0, 1)
 */
export function normalQuantile(p) {
  if (p < P_LOW) return tailQuantile(Math.sqrt(-2 * Math.log(p)));
  if (p > 1 - P_LOW) return -tailQuantile(Math.sqrt(-2 * Math.log(1 - p)));
  const q = p - 0.5;
  const r = q * q;
  return (horner(ACKLAM_A, r) * q) / horner([...ACKLAM_B, 1], r);
}

/**
 * The product's own target if set, else the org's, else 95%.
 * @param {{ productServiceLevel?: number | null | undefined, orgServiceLevel?: number | null | undefined }} params
 */
export function resolveServiceLevel({ productServiceLevel, orgServiceLevel }) {
  return productServiceLevel ?? orgServiceLevel ?? DEFAULT_SERVICE_LEVEL;
}

/**
 * Lead time of the chosen supplier, or the default with a flag when there is none to use.
 * @param {{ leadTimeDays?: number | null } | null | undefined} supplier
 * @returns {{ leadTimeDays: number, leadTimeDefaulted: boolean }}
 */
export function leadTimeFor(supplier) {
  const days = supplier?.leadTimeDays;
  if (typeof days === 'number' && days >= 1) {
    return { leadTimeDays: days, leadTimeDefaulted: false };
  }
  return { leadTimeDays: DEFAULT_LEAD_TIME_DAYS, leadTimeDefaulted: true };
}

/** @param {string} isoDate @returns {number} days since the epoch (UTC) */
const dayNumber = (isoDate) => Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS);

/**
 * Weekly demand in complete 7-day buckets ending yesterday, oldest first, from the bucket of the
 * first issue (review R7). Today is incomplete, so it and any later day (clock skew) are left
 * out: a partly elapsed week never counts as a full one.
 * @param {Array<{ date: string, quantity: number }>} daily
 * @param {Date} now
 * @returns {number[]}
 */
export function weeklyDemand(daily, now) {
  const yesterday = Math.floor(now.getTime() / DAY_MS) - 1;
  const complete = daily.filter((row) => dayNumber(row.date) <= yesterday);
  const [head] = complete;
  if (!head) return [];
  const oldest = Math.floor((yesterday - dayNumber(head.date)) / 7);
  const out = new Array(oldest + 1).fill(0);
  for (const row of complete) {
    out[oldest - Math.floor((yesterday - dayNumber(row.date)) / 7)] += row.quantity || 0;
  }
  return out;
}

/**
 * Mean weekly demand over a short history: everything issued so far over the 7-day periods
 * since the first issue, the current one included (too little history for complete weeks).
 * @param {Array<{ date: string, quantity: number }>} daily
 * @param {Date} now
 */
function shortHistoryWeeklyMean(daily, now) {
  const [head] = daily;
  if (!head) return null;
  const total = daily.reduce((sum, row) => sum + (row.quantity || 0), 0);
  const elapsedDays = Math.floor(now.getTime() / DAY_MS) - dayNumber(head.date) + 1;
  return total / Math.max(1, Math.ceil(elapsedDays / 7));
}

/**
 * History-only quantile of demand over the protection period, used when the ML service gives no
 * quantile: mean + z * sd of weekly demand, scaled to the period (the simple safety-stock rule).
 * With under MIN_WEEKS_FOR_SPREAD weeks of history the spread cannot be measured, so the
 * product's safety stock is added to the mean instead (the rule before H1); with no history at
 * all, the mean comes from a daily rate derived from the reorder point.
 * @param {{
 *   daily: Array<{ date: string, quantity: number }>,
 *   protectionDays: number,
 *   serviceLevel: number,
 *   fallbackDailyRate: number,
 *   safetyStock: number,
 *   now?: Date
 * }} params
 * @returns {{ mean: number, quantile: number, method: 'normal_history' | 'mean_plus_safety_stock' }}
 */
export function historyLeadTimeDemand({
  daily,
  protectionDays,
  serviceLevel,
  fallbackDailyRate,
  safetyStock,
  now = new Date(),
}) {
  const weeks = protectionDays / 7;
  const weekly = weeklyDemand(daily, now);
  if (weekly.length < MIN_WEEKS_FOR_SPREAD) {
    const avg = shortHistoryWeeklyMean(daily, now);
    const mean = avg === null ? fallbackDailyRate * protectionDays : avg * weeks;
    return {
      mean: round2(mean),
      quantile: round2(mean + safetyStock),
      method: 'mean_plus_safety_stock',
    };
  }
  const total = weekly.reduce((s, q) => s + q, 0);
  const avg = total / weekly.length;
  const mean = avg * weeks;
  const variance = weekly.reduce((s, q) => s + (q - avg) ** 2, 0) / (weekly.length - 1);
  const quantile = mean + normalQuantile(serviceLevel) * Math.sqrt(variance) * Math.sqrt(weeks);
  return { mean: round2(mean), quantile: round2(Math.max(0, quantile)), method: 'normal_history' };
}

/**
 * Order up to the reorder level: the level minus stock on hand and on order, never negative.
 * @param {{ currentStock: number, reorderLevel: number, onOrderQty?: number }} params
 */
export function computeOrderUpToQty({ currentStock, reorderLevel, onOrderQty = 0 }) {
  const level = Math.max(0, Math.ceil(reorderLevel));
  const need = level - currentStock - onOrderQty;
  // Stock on order that covers the level means nothing more should be ordered (F4).
  const coveredByOnOrder = onOrderQty > 0 && need <= 0;
  const coveredByStock = !coveredByOnOrder && need <= 0;
  const suggestedQty = Math.max(0, need);
  const explanation = `Suggested qty = reorderLevel(${level}) - currentStock(${currentStock}) - onOrder(${onOrderQty}) = ${suggestedQty}`;
  return {
    suggestedQty,
    reorderLevel: level,
    onOrderQty,
    coveredByOnOrder,
    coveredByStock,
    explanation,
  };
}

/** @param {number} x */
const round2 = (x) => Math.round(x * 100) / 100;

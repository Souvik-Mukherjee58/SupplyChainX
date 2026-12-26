// Purpose: Maps a weekly forecast to chart rows; the 80% band is drawn only when every plotted week has a valid interval, so a chart never shows a misleading partial band (overnight-7 E2).
// @ts-check

/** @typedef {import('../types/operations.js').ForecastPointDto} ForecastPointDto */

/** Weeks of history below which the ML service declines to forecast (ml-service MIN_HISTORY_WEEKS). */
export const MIN_HISTORY_WEEKS = 2;
/** Weeks of history from which the ML service calls a forecast reliable (FULL_HISTORY_WEEKS). */
export const RELIABLE_HISTORY_WEEKS = 8;

/** @param {unknown} v @returns {v is number} */
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * @typedef {object} ForecastChartRow
 * @property {string} date start of the forecast week
 * @property {number} predictedQty predicted total for that week
 * @property {[number, number] | null} interval the 80% band, or null when the week has no valid one
 */

/** @param {ForecastPointDto} p @returns {[number, number] | null} */
function validInterval(p) {
  const { lowerBound: lo, upperBound: hi, predictedQty: q } = p;
  return isNum(lo) && isNum(hi) && lo <= q && q <= hi ? [lo, hi] : null;
}

/**
 * @param {ForecastPointDto[] | undefined} points
 * @returns {{ rows: ForecastChartRow[], hasBand: boolean }}
 */
export function forecastChartData(points) {
  const rows = (points ?? [])
    .filter((p) => isNum(p.predictedQty))
    .map((p) => ({ date: p.date, predictedQty: p.predictedQty, interval: validInterval(p) }));
  return { rows, hasBand: rows.length > 0 && rows.every((r) => r.interval !== null) };
}

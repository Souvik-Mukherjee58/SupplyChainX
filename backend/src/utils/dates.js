// @ts-check

const MS_PER_DAY = 86_400_000;

/**
 * Current UTC Date instance.
 * @returns {Date}
 */
export function utcNow() {
  return new Date();
}

/**
 * Format date as UTC YYYY-MM-DD.
 * @param {Date | string | number} [input]
 * @returns {string}
 */
export function utcIsoDay(input = new Date()) {
  return new Date(input).toISOString().slice(0, 10);
}

/**
 * Format date as UTC YYYY-MM.
 * @param {Date | string | number} [input]
 * @returns {string}
 */
export function utcIsoMonth(input = new Date()) {
  return new Date(input).toISOString().slice(0, 7);
}

/**
 * Add signed whole days in UTC without local DST drift.
 * @param {Date | string | number} input
 * @param {number} days
 * @returns {Date}
 */
export function addDaysUtc(input, days) {
  const d = new Date(input);
  return new Date(d.getTime() + days * MS_PER_DAY);
}

/**
 * Start of UTC day (00:00:00.000Z) for the given date or offset days ago.
 * @param {Date | string | number} [input]
 * @returns {Date}
 */
export function startOfUtcDay(input = new Date()) {
  const d = new Date(input);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

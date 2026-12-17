// Purpose: Single catalog of API/domain error codes for backend, frontend and (via errorCodes.json) the ML service.
// @ts-check
import catalog from './errorCodes.json' with { type: 'json' };

/** @typedef {'4xx' | '5xx' | 'client'} ErrorFamily */

/**
 * @typedef {object} ErrorCodeEntry
 * @property {string} code
 * @property {number} status
 * @property {string} message
 * @property {ErrorFamily} family
 * @property {boolean} [reachable]
 * @property {string} [note]
 */

/**
 * The catalog data lives in errorCodes.json so the Python ML service reads the same file
 * (ml-service/app/error_catalog.py) instead of a generated copy.
 * @type {readonly ErrorCodeEntry[]}
 */
export const ERROR_CODE_CATALOG = Object.freeze(
  /** @type {ErrorCodeEntry[]} */ (catalog).map((entry) => Object.freeze({ ...entry }))
);

/** @type {Readonly<Record<string, ErrorCodeEntry>>} */
export const ERROR_CODES = Object.freeze(
  Object.fromEntries(ERROR_CODE_CATALOG.map((entry) => [entry.code, entry]))
);

/**
 * @param {string} code
 * @returns {boolean}
 */
export function isKnownErrorCode(code) {
  return Object.prototype.hasOwnProperty.call(ERROR_CODES, code);
}

/**
 * Return a catalogued code, failing fast so call sites cannot drift from the catalog.
 * @param {string} code
 * @returns {string}
 */
export function errorCode(code) {
  if (!isKnownErrorCode(code)) {
    throw new Error(`Unknown error code: ${code}`);
  }
  return code;
}
